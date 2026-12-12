# Engineering log: bringing ChronosRT up on QNX 8.0

What real execution on QNX exposed, and what changed because of it. Every result below was captured
from the target by `scripts/qnx-vm.ps1`; the raw files, including the flawed runs, are in
[`runs/`](../runs/README.md).

**Target:** `QNX chronos-qnx 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64`, 2 CPUs, 1 GB RAM, kernel
`procnto-smp-instr`, in VirtualBox 7.2.22 on a Windows 11 host with Hyper-V active. VM timings are
relative evidence only.

## 1. Cross-compiling was not enough

The agent compiled without warnings and passed its unit tests on QNX from the first version. Its
first benchmark was still wrong. Only running the timer engine on QNX showed why.

| Agent | Design | What the QNX run showed |
|---|---|---|
| 0.1.0 | Periodic timer; pulse *k* is taken to be release *k* | After a stall, overdue expirations are sometimes **coalesced** into one pulse. The index fell behind and latency drifted without bound (200 of 200 misses) |
| 0.2.0 | Periodic timer; the release is inferred from the wake time | Overdue expirations are sometimes **queued** instead. The burst was attributed to future releases, which gave **negative latency** (down to −1.65 ms) |
| 0.3.0 | A one-shot absolute timer, re-armed for every release | Each pulse belongs to exactly one known release. Across the six 0.3.0 runs (21 200 samples) there were **no negative latencies and no skipped releases** |

Ingest flags pulse-engine runs from agents 0.1 and 0.2. They stay in `runs/` as evidence.

## 2. A p99-only comparison missed a 3× regression

On the 0.2.0 runs, comparing only p99 called a 3× heavier workload an *improvement*: the median
execution time rose from 85.7 to 189.4 µs, but stalls in the noisy baseline had inflated its p99.
`compare` now tests the median and the tail separately. The same files now report REGRESSION.

## 3. Identical runs were not identical

Two runs of the same binary with the same configuration differed by 2.82 points in miss rate. That
led to the block bootstrap (misses come in bursts) and to A/A calibration (thresholds rise to twice
the measured run-to-run change). See [METHODOLOGY.md](METHODOLOGY.md) §2.

## 4. Execution time has two clusters in this VM

With the same 20 000-iteration workload, activations cluster near **63.1 µs** and near **85.7 µs**.
The mix shifts between runs: the v4 baseline sits almost entirely in the fast cluster, and the v3
baseline has its median in the slow one. The cause is not measured; host CPU frequency or placement
of the VM's virtual CPUs would both be consistent with it.

This matters for the headline result. See
[METHODOLOGY.md](METHODOLOGY.md#reading-the-headline-number).

## 5. Agent 0.3.0 results (VM, relative comparison only)

Period 1 ms, `SCHED_FIFO` priority 50, 5 000 samples (the 10 ms run has 1 000).

| Run | Engine | Workload | exec p50 | exec p99 | latency p50 | latency p99 | misses |
|---|---|---|---|---|---|---|---|
| baseline-v3 | pulse | cpu 20000 | 85.69 µs | 540.60 µs | 2.741 ms | 36.30 ms | 80.24 % |
| candidate-v3 | pulse | cpu 60000 | 250.73 µs | 1.591 ms | 4.176 ms | 39.26 ms | 87.70 % |
| ipc-v3 | pulse | ipc 100 | 659.16 µs | 4.856 ms | 16.30 ms | 73.29 ms | 97.54 % |
| baseline-nanosleep-v3 | nanosleep | cpu 20000 | 63.12 µs | 348.92 µs | 2.341 ms | 36.02 ms | 72.52 % |
| period10ms-v3 | pulse | cpu 20000 | 85.68 µs | 453.95 µs | 1.883 ms | 39.00 ms | 14.50 % |

The VM cannot hold a 1 ms period: both engines miss most deadlines, and stalls remain even at
10 ms. The pulse and nanosleep execution times differ because of the cluster mix in §4, not because
of the engine.

## 6. SSH to the QNX image

The QNX 8.0 image's sshd offers only `aes*-ctr` ciphers. With the default MAC, Windows OpenSSH 9.5
failed with `Corrupted MAC on input`, so the helper script pins `aes128-ctr` and `hmac-sha2-256`.
