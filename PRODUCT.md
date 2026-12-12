# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two audiences, weighted equally (confirmed 2026-12-06):

- **QNX embedded engineers** who maintain periodic real-time tasks on QNX SDP 8.0 targets. Their job: measure a build on a target, compare it with a known-good baseline, decide whether a change may ship, and find out why timing moved. They read percentiles, confidence intervals and deadline misses fluently and expect a tool that respects that.
- **QNX Global Hackathon 2026 judges** (Developer Tooling & Host Tools category) who meet the product through a demo under three minutes and a public repository. Their job: judge technological implementation, design, potential impact, and innovation/AI creativity, and decide whether the QNX integration and the evidence are real.

## Product Purpose

ChronosRT is a performance-engineering and deadline-regression platform for QNX-based real-time systems. A QNX-native agent measures periodic activations on the target (release, wake, end, execution cycles); host tools validate the telemetry, verify its provenance, compare a candidate run against a baseline with confidence-aware statistics, explain the result, and gate CI with an exit code. Success: a developer can go from "build" to "may this ship, and why" with evidence they can trust and reproduce.

## Positioning

- Measurement runs on QNX with native APIs (ClockCycles, SYSPAGE qtime, timer_create + SIGEV_PULSE, MsgReceive/MsgSend); AI and network never sit in the timing path.
- Verdicts are confidence-aware for real-time data: block bootstrap over autocorrelated samples, p50 and tail gates, deadline-miss gate with its own interval, and an A/A-calibrated noise floor.
- Every genuine run carries a verifiable evidence chain: telemetry SHA256, agent exit code, target uname, and the agent binary's SHA256 computed on the target and matched to the local build.
- Chronos Intelligence explains results deterministically and labels every statement as measured fact, hypothesis, data-quality issue, or recommended experiment.

## Operating Context

- Engineers run `scripts/qnx-vm.ps1` (doctor, build-agent, deploy, test, bench, suite) and the `chronos` CLI (validate, verify, summary, compare, gate, explain, report, demo); the dashboard reads the FastAPI service over a local SQLite database.
- The CI gate exits 0 PASS, 1 REGRESSION, 3 INCONCLUSIVE, and writes Markdown and JUnit reports.
- Current target: QNX 8.0.0 x86_64 in a VirtualBox 7.2.22 VM on a Hyper-V (NEM) Windows host.

## Capabilities and Constraints

- Dashboard screens required: Overview, Benchmark Explorer, Run Comparison, System Intelligence (provenance/integrity), CI Gate, Reports.
- Stack: React 19 + TypeScript + Vite 7 + Tailwind 4; charts are hand-built SVG (no chart library); Vitest tests.
- VM measurements are valid for relative comparison only; the UI must never imply hardware real-time guarantees from VM data.
- Genuine QNX data and synthetic demo data must never be visually confusable.
- Optional AI explanation layer: not built; the deterministic engine must stand alone.

## Brand Commitments

None existing. No logo, palette or typeface is committed (confirmed 2026-12-06); the redesign establishes the identity.

## Evidence on Hand

- Genuine QNX 8.0 evidence in `runs/` (agents 0.1.0–0.3.1; see `runs/README.md`), each run with a `.provenance.txt`.
- Headline facts: baseline-v3 → candidate-v3 REGRESSION (exec p50 +192.6%, misses 80.24% → 87.70%); A/A pair baseline-v4 / baseline-v4-repeat; candidate-v4 REGRESSION (exec p50 +307.1%).
- Synthetic demo scenarios exist only as `os=SYNTHETIC`, `environment=synthetic-test`.
- No hardware-target measurements exist. No users, customers, testimonials or adoption figures exist; none may be implied.

## Product Principles

1. Evidence before assertion: every number shown can be traced to a run, a hash and a command.
2. Honesty about limits is a feature: VM, synthetic and low-sample caveats are first-class, not footnotes.
3. The verdict is the headline; the statistics that justify it are one glance away.
4. One evaluation path: CLI, API, reports and dashboard must never disagree.
5. Facts and hypotheses are never blended.

## Accessibility & Inclusion

WCAG 2.2 AA (confirmed 2026-12-06): contrast, full keyboard operation with visible focus, and status never encoded by colour alone (verdicts and integrity states carry text and shape).
