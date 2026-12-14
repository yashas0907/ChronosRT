# Benchmark methodology

This document states what ChronosRT measures, how it decides a verdict, and what its numbers do
not mean. It is written for embedded engineers who will check the reasoning, and for reviewers
who need to know which claims the data supports.

## 1. What is measured

The agent runs one periodic task at period *T* and relative deadline *D* (default *D = T*). For
each activation *k* it records, on the target:

| Quantity | Definition | Source |
|---|---|---|
| release *r_k* | scheduled absolute time: `first + k·T` | computed, then armed as a one-shot `CLOCK_MONOTONIC` timer |
| wake *w_k* | monotonic time when the task runs after the timer pulse | `clock_gettime(CLOCK_MONOTONIC)` |
| execution *e_k* | cycles spent in the workload only, in ns | `ClockCycles()` delta ÷ `cycles_per_sec` |
| end *f_k* | monotonic time when the work finished | `clock_gettime(CLOCK_MONOTONIC)` |

Derived per activation:

* **wake latency** = *w_k − r_k*: how late our task started, from all causes together;
* **response time** = *f_k − r_k*;
* **deadline miss** when response time > *D*;
* run-level: miss rate, longest run of consecutive misses, release interval jitter.

Execution time comes from the cycle counter, the others from the monotonic clock, so response is
not exactly latency + execution. The difference is the cost of reading the clocks, which is a
few hundred ns.

### Controls

* `SCHED_FIFO` at the requested priority (recorded, including whether it was applied).
* Warm-up activations (default 50; 100 in the recorded runs) are executed and discarded.
* No allocation or I/O in the loop; the buffer is preallocated and JSON written afterwards.
* One-shot timer per release, so every sample is attributed to exactly one release (see
  [ARCHITECTURE.md](ARCHITECTURE.md)).
* A late timer is not skipped: if release *k* is already in the past, the timer fires at once and
  the lateness appears as wake latency. Backlog is therefore visible, not hidden.

### Workloads

`cpu` (a deterministic integer loop of `--param` iterations), `mem` (touches `--param` KiB) and
`ipc` (`--param` synchronous QNX message round trips to a server thread). The workload is the
"code under test": a candidate build is represented by a different workload size, a different
engine or a different binary.

## 2. Comparing two runs

For each metric (response, execution, wake latency), ChronosRT tests **two percentiles**: the
median (p50) and the tail (p99 by default).

A percentile **regresses** when both of these hold:

1. it grew by more than the threshold (default 10 %, or the A/A-calibrated threshold below); and
2. the 95 % confidence interval of *candidate − baseline* lies entirely above zero.

It **improves** under the mirror conditions. Otherwise the result is no change. A metric regresses
if either its p50 or its tail regresses.

The **deadline-miss rate** regresses when it grew by more than the tolerance (absolute, default
0) **and** its 95 % CI excludes zero.

The **overall verdict** is REGRESSION if anything regressed, IMPROVEMENT if something improved
and nothing regressed, NO_CHANGE otherwise, and INCONCLUSIVE if either run has fewer than 30
samples.

Why test the median as well as the tail: a regression that shifts the whole distribution can
leave p99 nearly unchanged when the tail is dominated by platform stalls. In the v4 runs, the tail
of response time is set by VM stalls, while the median execution time quadrupled.

### Confidence intervals: circular block bootstrap

Real-time samples are **autocorrelated**: a timer stall or preemption hits several consecutive
activations, so misses come in bursts. A classic bootstrap that resamples single activations
treats a 40-activation stall as 40 independent events and produces intervals that are too narrow.

ChronosRT resamples **contiguous blocks** of ⌈√n⌉ activations (71 for 5 000 samples), wrapping
around the end of the run, for 300 iterations with a fixed seed (1234). Each iteration uses the
same block positions for every metric and for the miss indicator, so all intervals come from one
coherent resample. The seed makes every verdict reproducible bit for bit, so the API can safely
cache evaluations.

Measured effect on our recorded task: for the change in its wake-delay p99 between two identical runs,
the classic bootstrap gave [−3.47, −0.29] ms (a false "improvement") and the block bootstrap gave
[−5.87, +1.52] ms (no change).

### Run-to-run noise: A/A calibration

Resampling within a run cannot see variation **between** runs: the VM, host load or thermal state
can shift a whole run. On genuine QNX VM data, `baseline-v4` and `baseline-v4-repeat` were the same
binary with the same configuration, yet their miss rates were 85.38 % and 82.56 %. Even the block
bootstrap reported that 2.8 pp drop as significant (CI −5.58 … −0.20 pp). In the improving
direction it does not fail the gate, but a regression of that size would have.

So `--aa <repeat of the baseline>` measures the change between two identical runs and raises
every threshold to **twice** that change:

* threshold(metric, percentile) = max(threshold, 2 × |A/A change %|)
* miss tolerance = max(tolerance, 2 × |A/A miss-rate change|)

With that calibration, `candidate-v4` is gated with an execution p99 threshold of 29.7 % and a
miss tolerance of 5.64 pp. Its execution p50 +307.1 % and p99 +161.9 % still regress; its −1.96 pp
miss-rate change is correctly treated as noise.

**Recommended protocol:** for every candidate, record baseline, a repeat of the baseline, and
candidate in the same boot of the same target (`qnx-vm.ps1 suite` does this), and gate with `--aa`.

### Reading the headline number

`candidate-v4` runs three times the loop iterations of `baseline-v4`, yet its median execution time is
4.07 times higher. The extra factor does not come from the workload. In this VM, execution time falls into two
clusters, about 63.1 µs and 85.7 µs for the 20 000-iteration workload, and the mix differs between runs:

| Run | fast cluster (<70 µs per 20 000 iterations) | slow cluster (80–95 µs) | p50 |
|---|---|---|---|
| `baseline-v4` | 93 % | 2 % | 63.1 µs |
| `baseline-v4-repeat` | 94 % | 1 % | 63.1 µs |
| `candidate-v4` (÷3) | 30 % | 47 % | 257.0 µs = 3 × 85.7 |

Cluster against cluster, the workload accounts for ×3.00 (63.1 → 189.3 µs) and the shift to the slow
cluster for the remaining ×1.36. The REGRESSION verdict holds either way, because +200 % is far beyond
every threshold.

Two lessons follow. A single A/A repeat does not reveal every platform state: here both baselines
happened to sit in the fast cluster. And comparing the measured ratio with the configured one, as
Chronos Intelligence does, is what exposed it. The cause of the two clusters has not been measured.

## 3. Chronos Intelligence

Deterministic rules over recorded samples. Each finding is labelled:

| Kind | Meaning | Example from genuine data |
|---|---|---|
| fact | computed from the samples | "Execution p50 63.12 → 256.98 µs (+307.1 %)" |
| hypothesis | consistent with the data, not proven by it | "Execution change does not track the workload size change (×3.00 vs ×4.07)" |
| data quality | limits on trust | "Measured in a virtual machine" |
| recommendation | the measurement that would settle a hypothesis | "Repeat on physical hardware"; "Repeat with a longer period" |

ChronosRT never states a cause as fact unless it is measured. Wording like "consistent with" and
"likely" marks a hypothesis, and the dashboard draws hypotheses in a separate dashed panel.

## 4. Data integrity

A run counts as QNX evidence only if its header says QNX **and** its provenance record verifies
(see [ARCHITECTURE.md](ARCHITECTURE.md) §2). Synthetic and simulator data are labelled at
generation, rejected as QNX by the synthetic generator, hatched in the dashboard, and never used
for the Overview verdict.

## 5. Limitations and caveats

* **Scope.** The published runs time ChronosRT's own task. They do not evaluate the QNX RTOS, its timers,
  scheduler or message passing, and make no comparison with another operating system.
* **VM timing is not real-time evidence.** Every QNX run in `runs/` was measured in VirtualBox
  7.2 running on Hyper-V (NEM), where our task is often woken late. Absolute numbers (83 %
  misses at 1 ms) describe our task in this VM, not QNX. Use them only to compare builds measured under the
  same conditions.
* **Physical hardware is untested.** The agent cross-compiles for aarch64le, but no board was
  available.
* **Cycle-counter rate.** On x86_64, `cycles_per_sec` may differ between boots. Runs from different
  boots are compared with a warning.
* **No attribution of stalls.** ChronosRT sees *that* a wake was late, not *why*. QNX kernel event
  tracing (TraceEvent / System Profiler) would attribute stalls to interrupts or other threads; it
  is not yet integrated.
* **Single task.** One periodic task per run; interference from other tasks is whatever the
  target was doing.
* **Statistics.** 95 % intervals mean roughly one false signal in twenty independent tests of a
  true null at each percentile. Gating p50 and p99 for three metrics plus misses is seven tests
  per comparison. A/A calibration reduces, but does not remove, false positives caused by
  platform noise. Fewer than 30 samples gives INCONCLUSIVE; 5 000 are recommended.
* **Workload as proxy.** The `cpu`, `mem` and `ipc` workloads stand in for application code. To
  gate a real application, link its periodic job in place of the workload.
