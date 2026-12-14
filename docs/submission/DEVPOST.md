# Devpost submission text

**Project name:** ChronosRT

**Category (select on the form):** Developer Tooling & Host Tools
**Tagline:** Deadline regression testing for QNX: measured on target, verified, explained, enforced in CI.
**Repository:** https://github.com/yashas0907/ChronosRT · **Video:** _(YouTube link: not recorded yet)_

## Inspiration

Real-time bugs rarely crash. A build gets slower, passes every functional test, and starts
missing deadlines on the vehicle or the robot. We wanted timing to be gated in CI the way unit
tests are: with evidence an engineer can check.

## What it does

ChronosRT runs a periodic task on a QNX SDP 8.0 target and records every activation: release,
wake, execution cycles and end. Each run returns with a provenance record (command, exit code,
target `uname`, telemetry SHA256, and the agent binary's SHA256 computed on the target). The host
re-verifies it, compares baseline and candidate per metric at the median and the tail with a
seeded circular block bootstrap, and calibrates thresholds with an A/A repeat so platform noise is
not reported as a regression. Chronos Intelligence, a deterministic and offline rule engine,
separates measured facts from labelled hypotheses and recommends the next measurement.
`chronos gate` exits 1 on regression and writes Markdown and JUnit. A six-screen dashboard centres
on a Marey train graph of recorded activations.

## Potential impact

QNX runs in vehicles, medical devices, trains and robots, where a late answer can be as bad as a wrong
one. Take a brake or motor controller with a 1 ms control loop. A library update adds 190 µs to each
cycle. Unit tests still pass, the binary still meets its spec on an idle bench, and the lost margin
surfaces months later under load, when finding the responsible commit is expensive.

ChronosRT moves that discovery to the commit that caused it. The user is the engineer who owns a
periodic task on QNX: they keep a baseline in the repository, and `chronos gate` blocks the merge with
the metric, the confidence interval and the evidence. A real-time foundation such as QNX is what makes
this worthwhile: priorities, absolute timers and deadlines give a task a timing contract to regress
against.

## What is new here

* **The evidence is part of the result.** A verdict is tied to the telemetry hash, the target's
  `uname` and the binary's hash computed on the target. A run without a provenance record is marked as not verified.
* **The tool measures its own noise.** An A/A repeat sets the thresholds, so a noisy platform raises
  the bar instead of raising false alarms. Too little data gives INCONCLUSIVE, not a pass.
* **Explanations that cannot bluff.** Chronos Intelligence uses deterministic rules, not a language
  model, and labels every statement as fact, hypothesis or next experiment. On our own headline run it
  reported that execution grew ×4.07 for a ×3 workload. That led us to find that part of the increase
  was not caused by the workload (`docs/METHODOLOGY.md`).
* **A train graph for deadlines.** Railway timetables have shown delay spreading since the 1880s.
  Here each activation is a train, so a hold-up and its backlog are visible at a glance.

## How we built it

* **Agent (C11, `qcc`):** `timer_create(CLOCK_MONOTONIC)` with `SIGEV_PULSE`, a one-shot
  `TIMER_ABSTIME` timer per release, `MsgReceive` on a private channel, `ClockCycles()`,
  `SCHED_FIFO`, a preallocated buffer, and an IPC workload using `MsgSend`/`MsgReply`.
* **Target:** QNX 8.0.0 image built with `mkqnximage --type=vbox`, driven by a PowerShell script
  over SSH with a project-only key.
* **Host:** Python (FastAPI, SQLite) with one `evaluate()` shared by CLI, API and reports.
* **Dashboard:** React 19, TypeScript, Vite, Tailwind 4, hand-built SVG, designed to WCAG 2.2 AA contrast and
  keyboard rules.

## Where to verify the QNX connection

| What | Where |
|---|---|
| Timer pulse, `MsgReceive`, one-shot `TIMER_ABSTIME` release | `agent/src/engine.c` (`engine_pulse`) |
| `ClockCycles()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec`, `_syspage_ptr->num_cpu`, `SCHED_FIFO` | `agent/src/platform.c` |
| `MsgSend` / `MsgReceive` / `MsgReply` IPC workload | `agent/src/workload.c` |
| `qcc` build for x86_64 and aarch64le | `agent/Makefile` |
| QNX image build, deploy, on-target binary hash, bench | `scripts/qnx-vm.ps1`, `docs/QNX_RUNBOOK.md` |
| Output captured on QNX 8.0: `uname`, `test_core` results, 11 telemetry runs with provenance | `runs/` (index in `runs/README.md`) |

## Build and run

* **QNX version:** QNX SDP 8.0 (QNX Everywhere); target reports `QNX 8.0.0 2026/10/30 x86pc x86_64`.
* **Target:** x86_64 virtual machine built with `mkqnximage --type=vbox`, running in VirtualBox 7.2.22
  on a Windows 11 host with Hyper-V active. QEMU and physical boards were not tested.
* **Toolchain:** `qcc` from SDP 8.0 (GCC 12.2.0, `gcc_ntox86_64`; `gcc_ntoaarch64le` also builds).
  Host tools: Python ≥ 3.11 with uv, Node.js ≥ 20.19.
* **Steps:** README "Quick start" (dashboard on the recorded QNX runs: no QNX needed) and
  `docs/QNX_RUNBOOK.md` (image, boot, build, deploy, `test_core`, benchmarks on QNX).

## Created during the hackathon

Work started on 6 December 2026, inside the submission period. The public repository is a snapshot of
a private development repository, so it does not show the day-by-day commits. The QNX captures in
`runs/` carry timestamps from 6 to 12 December 2026.

## Challenges

Our first two agents were wrong, and genuine QNX runs showed it. When our task fell
behind in the VM, timer pulses no longer matched releases one to one, so our delay figures drifted or
went negative. Re-arming a one-shot absolute timer per release fixed the attribution. We kept the
flawed runs as evidence and ingest flags them. A second surprise: two identical runs differed by
2.8 points in miss rate, and even a block bootstrap called that significant, which led to A/A
calibration.

## Accomplishments

* `test_core` passes on QNX 8.0; 11 genuine runs with provenance, the latest three with binary
  identity verified on the target.
* A workload ×3 regression is caught (exec p50 +307.1 %, exit 1) while a −1.96 pp miss-rate move is
  correctly treated as noise.
* The product uses no external AI service and no API keys; everything runs offline.
* GitHub CI re-checks the telemetry hash of every recorded run and re-runs the regression gate on those
  recorded runs at each push. CI does not run QNX itself.

## What we learned

Timing evidence needs provenance and noise calibration as much as it needs statistics, and a
virtual machine can dominate a deadline metric. ChronosRT now says so instead of hiding it.

## What's next

A physical QNX board (the aarch64le build is ready), kernel event tracing to attribute late wake-ups,
and multi-task interference scenarios.

## Honest limits

All measurements time our own task on QNX 8.0 in a VirtualBox VM on a Windows host with Hyper-V active,
where the task is often woken late. We use them only to compare builds of that task. They are not an
evaluation of QNX or a claim about hardware. In the headline comparison only execution time regressed: response
time is dominated by late wake-ups and the miss rate stayed within noise. The provenance hashes detect
accidental changes; they are not signed.

## Development note

Built with the help of an AI coding assistant. The product itself calls no AI service.

**Built with:** QNX SDP 8.0, qcc, C11, Python, FastAPI, SQLite, React, TypeScript, Vite,
Tailwind CSS, VirtualBox.
