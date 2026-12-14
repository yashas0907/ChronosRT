# ChronosRT

[![CI](https://github.com/yashas0907/ChronosRT/actions/workflows/ci.yml/badge.svg)](https://github.com/yashas0907/ChronosRT/actions/workflows/ci.yml)

**Deadline regression testing for QNX real-time software.** ChronosRT measures every activation
of a periodic task on a QNX SDP 8.0 target, records and re-checks where the numbers came from, decides with
statistics whether a new build made timing worse, explains why in plain language, and fails CI
when it did.

![ChronosRT Overview: latest genuine QNX gate, evidence chain and train graph](docs/images/overview.png)

> **Measured, not simulated.** Every QNX figure in this README comes from `runs/`: telemetry
> produced by `chronos-agent` on QNX 8.0.0 (x86_64) and fetched together with a provenance record
> whose SHA256 hashes are re-verified at ingest. That target is a VirtualBox VM, so the numbers
> support **relative** comparison only. They say nothing about real-time performance on physical
> hardware.

**Reviewing this for the hackathon?** The fastest route needs no QNX install: follow
[Quick start A](#a-dashboard-with-the-recorded-qnx-evidence-no-qnx-needed), then press **Start guided
tour**. The QNX-specific code is in [`agent/src/engine.c`](agent/src/engine.c),
[`platform.c`](agent/src/platform.c) and [`workload.c`](agent/src/workload.c), and the output captured
on QNX is in [`runs/`](runs/README.md).

**Codelab:** [write a real-time periodic task on QNX 8.0, and fail the build when it misses a
deadline](codelab/periodic-task/README.md). About 35 minutes, on any QNX 8.0 target.

## Why

A real-time regression rarely shows up as a crash. A build that is 3× slower in its median
execution still passes functional tests, until it misses deadlines in the field. Timing data is
also noisy: on a VM, two identical runs can differ by several percentage points in miss rate.
Engineers need a tool that answers three questions with evidence:

1. **Did timing get worse?** Not "is the mean higher", but whether the median or the tail changed
   beyond a threshold, with a confidence interval that excludes zero and is larger than the noise
   between two identical runs.
2. **Can I trust the data?** Which binary ran, on which target, and has the file been altered?
3. **Why did it change?** Wake-up delay or execution time? A burst or a drift? A config change?

## What ChronosRT does

| | |
|---|---|
| **QNX agent** (`agent/`, C11) | A periodic task driven by a QNX timer pulse (`timer_create` + `SIGEV_PULSE` → `MsgReceive`), one-shot absolute timer per release, `ClockCycles()` execution timing, `SCHED_FIFO` priority, a preallocated sample buffer and no I/O inside the measurement loop. Workloads: CPU, memory, and QNX message-passing IPC (`MsgSend`/`MsgReceive`/`MsgReply`). |
| **Evidence chain** | Each run is fetched with a provenance record: agent command, exit code, target `uname`, telemetry SHA256, and the agent binary's SHA256 computed **on the QNX target** and compared with the local build. The agent embeds the git commit it was built from. |
| **Statistics** (`host/backend`) | Per-metric p50 and tail (p99) changes with 95 % confidence intervals from a seeded **circular block bootstrap**, which keeps bursts of misses together. Optional **A/A calibration** raises each threshold to twice the change measured between two identical runs. |
| **Chronos Intelligence** | Deterministic, offline analysis that separates **measured facts**, **hypotheses**, **data-quality limits** and **recommended next measurements**. No AI service, no API key, no data leaves the machine. |
| **CI gate** | `chronos gate` exits `0` PASS, `1` REGRESSION, `3` INCONCLUSIVE, `2` input error, and writes Markdown and JUnit XML. |
| **Dashboard** (`host/dashboard`) | Six screens built around a **Marey train graph** of recorded activations, with a seven-step guided tour. |

![Train graph of our task's recorded activations in the VM: delayed wake-ups, then the backlog draining](docs/images/train-graph.png)

The train graph above is drawn from recorded timestamps of our own task (run `candidate-v4`) in the VM: each line
runs from the timer release to the thread's wake to the end of its work. Releases arrive every
millisecond. In this window our task is held up in the VM, its wakes are delayed, and the backlog
drains. No point is interpolated.

## Results on QNX 8.0 (VirtualBox VM, relative evidence only)

All from `runs/`, agent 0.3.x, 1 ms period, 1 ms deadline, `SCHED_FIFO` priority 50, 5 000
activations per run. Reproduce with the commands in [Quick start](#quick-start).

| Gate | Result | Exit |
|---|---|---|
| `baseline-v3` → `candidate-v3` (workload ×3) | **REGRESSION**: exec p50 **+192.6 %**, exec p99 +194.2 %, misses 80.24 % → 87.70 % (CI +4.66 … +10.31 pp). Hypothesis: consistent with the workload change (median execution ×2.93 for ×3.00 workload). | 1 |
| `baseline-v4` → `baseline-v4-repeat` (A/A, identical config) | PASS: no metric regressed. The miss rate still moved 85.38 % → 82.56 %, which is platform noise. That is why calibration exists. | 0 |
| `baseline-v4` → `candidate-v4`, A/A-calibrated | **REGRESSION**: exec p50 **+307.1 %**, exec p99 +161.9 % (threshold raised to 29.7 % by calibration). Miss-rate change −1.96 pp is within the calibrated 5.64 pp tolerance. Hypothesis: execution does **not** track the ×3 workload change (×4.07). | 1 |

**Read +307 % with care.** The workload grew ×3, not ×4. In this VM, execution time falls into a fast
and a slow cluster, and the candidate's median landed in the slow one. The regression is real (fast
cluster against fast cluster: 63.1 to 189.3 µs, exactly ×3), but part of its size is not the
workload. ChronosRT flagged this itself, as the ×4.07 hypothesis above. Details:
[docs/METHODOLOGY.md](docs/METHODOLOGY.md#reading-the-headline-number).

**What these numbers are.** They time our own benchmark task, build against build, on one VM. Most of
its activations miss the 1 ms deadline because the task often wakes late in this VirtualBox-on-Hyper-V
setup. They are not an evaluation of QNX, its timers or its scheduler, and they are not compared with
any other operating system. ChronosRT labels VM data "relative only" for this reason.

## Quick start

### A. Dashboard with the recorded QNX evidence (no QNX needed)

Requirements: Python ≥ 3.11 with [uv](https://docs.astral.sh/uv/), Node.js 20.19 or newer (Vite 7).

```powershell
cd host/backend
uv sync
uv run chronos --db ../../data/demo.db demo      # loads runs/*.jsonl (+ 3 hatched synthetic scenarios)
uv run chronos --db ../../data/demo.db serve     # API on http://127.0.0.1:8000
```

In a second terminal:

```powershell
cd host/dashboard
npm install
npm run dev                                       # http://localhost:5173
```

Open the dashboard and press **Start guided tour**. `demo --no-synthetic` loads QNX evidence only.

### B. Gate two runs from the command line

```powershell
cd host/backend
uv run chronos gate ../../runs/20261206T160550Z-baseline-v4.jsonl ../../runs/20261206T160604Z-candidate-v4.jsonl `
    --aa ../../runs/20261206T160557Z-baseline-v4-repeat.jsonl --report gate.md --junit junit.xml
uv run chronos verify ../../runs/20261206T160604Z-candidate-v4.jsonl
uv run chronos explain ../../runs/20261206T160550Z-baseline-v4.jsonl ../../runs/20261206T160604Z-candidate-v4.jsonl
```

### C. Measure on QNX yourself

* **QNX version:** QNX SDP 8.0 (QNX Everywhere); the target reports QNX 8.0.0, x86_64.
* **Target:** an x86_64 VM image built with `mkqnximage --type=vbox`, running in VirtualBox 7.2.22
  on a Windows 11 host with Hyper-V active. QEMU and physical boards have not been tested.
* **Toolchain:** `qcc` from SDP 8.0 (GCC 12.2.0; `gcc_ntox86_64`, and `gcc_ntoaarch64le` also builds).

Full steps in [docs/QNX_RUNBOOK.md](docs/QNX_RUNBOOK.md):

```powershell
.\scripts\qnx-vm.ps1 doctor        # read-only check of SDP, VirtualBox, VM, SSH, target
.\scripts\qnx-vm.ps1 keygen        # project SSH key in vm\keys (git-ignored; ~/.ssh untouched)
.\scripts\qnx-vm.ps1 image         # mkqnximage --type=vbox
.\scripts\qnx-vm.ps1 up
.\scripts\qnx-vm.ps1 build-agent   # qcc, x86_64 (the VM target)
.\scripts\qnx-vm.ps1 deploy        # scp + verify binary SHA256 on target
.\scripts\qnx-vm.ps1 suite -Tag v5 # test_core on QNX, then baseline / repeat / candidate benches
.\scripts\qnx-vm.ps1 demo          # load runs\ into data\demo.db
```

## Documentation

| Document | For |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data flow, QNX integration details |
| [docs/METHODOLOGY.md](docs/METHODOLOGY.md) | What is measured, how verdicts are decided, limitations |
| [docs/REFERENCE.md](docs/REFERENCE.md) | CLI commands, HTTP API, telemetry format, exit codes |
| [docs/QNX_RUNBOOK.md](docs/QNX_RUNBOOK.md) | QNX VM setup and execution, step by step |
| [runs/README.md](runs/README.md) | Index of every genuine QNX evidence file |
| [DESIGN.md](DESIGN.md) | Dashboard visual system, train graph rationale, accessibility |
| [docs/ENGINEERING_LOG.md](docs/ENGINEERING_LOG.md) | What running on real QNX exposed, and the fixes |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development workflow and evidence rules |

## Repository layout

```
agent/            C11 QNX measurement agent: Makefile, src/, include/, tests/test_core.c
schema/           telemetry-v1 JSON Schema (JSON Lines: header, samples, footer)
host/backend/     Python package `chronosrt`: ingest, stats, compare, provenance, insights,
                  reports, SQLite store, FastAPI, `chronos` CLI (61 pytest tests)
host/dashboard/   React 19 + TypeScript + Vite + Tailwind 4, hand-built SVG charts (18 Vitest tests)
scripts/          qnx-vm.ps1: VM lifecycle, build, deploy, bench with provenance, doctor
runs/             genuine QNX output only, never edited by hand
docs/             architecture, methodology, reference, runbook, images
```

## Verification status

| Check | Status |
|---|---|
| Agent cross-compiles with `qcc` (SDP 8.0) for x86_64 and aarch64le, `-Wall -Wextra`, no warnings | verified |
| `test_core` unit tests executed **on QNX 8.0** | passed, output in `runs/*-test_core-on-qnx.txt` |
| Benchmarks executed on QNX 8.0 | 11 runs in `runs/`, each with a provenance record and telemetry SHA256 (4 from agents 0.1/0.2 kept as flawed evidence and flagged at ingest) |
| Agent binary SHA256 verified on the target | the 3 agent-0.3.1 runs (`*-v4`); earlier runs predate this check |
| Backend tests | 61 passed |
| Dashboard tests and production build | 18 passed; build succeeds |
| CLI, API and dashboard verdicts | one shared evaluation path; agreement covered by tests |
| Physical QNX hardware | **not tested**: no board available |

## Known limitations

* **VM only.** All QNX data comes from VirtualBox on a Hyper-V host, where our task is often
  woken late. Use it for relative comparison only.
* **No physical hardware run yet.** The agent cross-compiles for aarch64le but has only executed
  on x86_64 in the VM.
* **`ClockCycles()` rate** is read from the system page; on x86_64 it may vary between boots.
  Compare runs from the same boot or board; ChronosRT warns when `cycles_per_sec` differs.
* **No kernel tracing yet.** TraceEvent / System Profiler integration would attribute late wake-ups to
  interrupts or other threads; it is planned, not built.
* **Statistics** assume the run is long enough: fewer than 30 samples gives INCONCLUSIVE. Block
  bootstrap handles autocorrelation within a run, but not drift between boots; use an A/A repeat.
* **Hypotheses are hypotheses.** Chronos Intelligence labels them and never presents them as facts.

## Licence

MIT, see [LICENSE](LICENSE). Bundled fonts (Barlow, Barlow Semi Condensed) are under the SIL Open
Font License 1.1. QNX and QNX SDP are products of BlackBerry QNX and are not redistributed here;
building the agent requires your own SDP licence.
