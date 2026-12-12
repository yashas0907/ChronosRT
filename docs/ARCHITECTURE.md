# ChronosRT architecture

ChronosRT has two halves that never share a process: a small C agent that measures on the QNX
target, and host tools that verify, analyse, gate and display what the agent recorded. All
analysis, including Chronos Intelligence, runs **on the host after collection**. Nothing in the
measurement loop does I/O, networking or analysis.

```mermaid
flowchart LR
  subgraph T["QNX 8.0 target (VM or board)"]
    A["chronos-agent<br/>timer pulse → MsgReceive<br/>ClockCycles, SCHED_FIFO<br/>preallocated buffer"]
    TC["test_core<br/>unit tests"]
    A -->|"after the last activation"| J["run.jsonl<br/>telemetry-v1"]
  end
  subgraph H["Host (Windows / Linux)"]
    S["scripts/qnx-vm.ps1<br/>build · deploy · bench"]
    P["provenance.txt<br/>command, exit, uname,<br/>telemetry SHA256,<br/>binary SHA256 local + target"]
    subgraph B["chronosrt (Python)"]
      I["ingest + verify"] --> DB[("SQLite")]
      DB --> E["evaluate()<br/>block bootstrap · A/A floor<br/>Chronos Intelligence"]
      E --> CLI["chronos CLI<br/>gate · report · explain"]
      E --> API["FastAPI /api/*"]
    end
    API --> UI["Dashboard<br/>React · Train Graph"]
    CLI --> CI["CI: exit code<br/>Markdown · JUnit"]
  end
  S -- "qcc build, scp, ssh" --> A
  J -- "scp" --> S
  S --> P
  S --> I
  P --> I
```

## 1. The QNX agent (`agent/`)

C11, built with `qcc` from QNX SDP 8.0 for `x86_64` and `aarch64le` (`make ARCH=...`), compiled
with `-Wall -Wextra` and no warnings. The same sources build a POSIX simulator (`make sim`) for
host-side unit tests; simulator output is labelled `posix-sim` and QNX builds refuse that label.

### QNX-specific implementation

| Concern | QNX mechanism | Where |
|---|---|---|
| Periodic release | `ChannelCreate(_NTO_CHF_PRIVATE)`, `ConnectAttach`, `timer_create(CLOCK_MONOTONIC)` with `SIGEV_PULSE_INIT`, `timer_settime(TIMER_ABSTIME)` | `src/engine.c` (`engine_pulse`) |
| Waiting for a release | `MsgReceive()` on the private channel, retried on `EINTR`; only the agent's pulse code is accepted | `src/engine.c` |
| Release attribution | **One-shot absolute timer re-armed per release**, so the pulse received after arming release *k* is release *k* | `src/engine.c` |
| Execution timing | `ClockCycles()` delta, converted with `SYSPAGE_ENTRY(qtime)->cycles_per_sec` using overflow-safe 128-bit arithmetic | `src/platform.c`, `src/timeconv.c` |
| CPU count | `_syspage_ptr->num_cpu` | `src/platform.c` |
| Priority | `pthread_setschedparam(SCHED_FIFO)`; failure is recorded as `priority_applied=false`, never hidden | `src/platform.c` |
| IPC workload | a server thread on its own channel; `--param` synchronous `MsgSend` / `MsgReceive` / `MsgReply` round trips per activation | `src/workload.c` |
| Alternative engine | `clock_nanosleep(TIMER_ABSTIME)` for comparison with the pulse path | `src/engine.c` |

Why one-shot and not a periodic timer: genuine runs in the VM showed that after a stall, due
expirations of a periodic timer arrive sometimes as one pulse and sometimes as a burst, and a
pulse carries nothing that identifies its release. Agent 0.1.0 mapped pulse *k* to release *k*
(latency drifted without bound); 0.2.0 guessed from wake time (negative latencies). Both runs are
kept in `runs/` as evidence and are flagged at ingest. Agent 0.3.0 arms exactly one expiration at
a time. If the release is already in the past, the timer fires at once and the lateness appears as
wake latency, which is the correct catch-up semantics.

### Measurement loop rules

* The sample buffer is allocated before the first release.
* Per activation the loop records `release_ns`, `wake_ns` (monotonic clock at wake),
  `exec_cycles` (around the workload only) and `end_ns`. Nothing else.
* No allocation, printing, file or network I/O inside the loop. JSON is written after the last
  activation.
* Warm-up activations (`--warmup`) are executed and discarded.

### Telemetry (`schema/telemetry-v1.schema.json`)

JSON Lines (`schema_version` 1): one header (agent version, `build {commit, compiler, target}`, platform with
`cycles_per_sec`, CPU count and `environment`, and the full configuration), one line per
activation (`release_ns`, `wake_ns`, `end_ns`, and the derived `latency_ns`, `exec_ns`, `response_ns`, `miss`; `exec_ns` is converted from cycles after the run), and one footer (counts, status). The agent embeds the git commit it was built from
(`CHRONOS_BUILD_COMMIT`, with `-dirty` if the tree had changes).

## 2. Evidence chain (`scripts/qnx-vm.ps1`, `chronosrt/provenance.py`)

`qnx-vm.ps1 bench` runs the agent over SSH, fetches the JSONL with `scp`, and writes
`<stamp>-<label>.provenance.txt` containing the exact agent command, its exit code, the target's
`uname -a`, the telemetry SHA256, the host time, the ChronosRT commit, the agent version and build
commit, and the agent binary's SHA256 **both locally and as computed on the target** with
`openssl dgst -sha256`. `bench` refuses to run if the two binary hashes differ.

`chronos ingest` and `chronos verify` re-check that record every time:

| Check | Passes when |
|---|---|
| source | the header says QNX; VM runs pass with a warning (relative only) |
| build commit | the telemetry header carries the commit the agent was built from (warning if built from a dirty tree, or from an agent older than 0.3.1) |
| provenance record | a sidecar exists for a QNX run |
| telemetry hash | the file's SHA256 today equals the hash taken at capture |
| agent exit | the agent exited 0 |
| target identity | the target `uname` matches the telemetry header |
| binary identity | the binary hashed on the target equals the local build |

The result is `verified`, `verified-with-warnings` or `failed`. Sources are classified as
`qnx-hw`, `qnx-vm`, `posix-sim`, `synthetic` or `unknown`. Only `qnx-hw` and `qnx-vm` are
"genuine QNX", and only those can headline the dashboard.

## 3. Host analysis (`host/backend/src/chronosrt`)

| Module | Role |
|---|---|
| `ingest.py` | parse and validate telemetry, check internal consistency, flag known-flawed agent versions |
| `stats.py` | percentiles, jitter, miss runs |
| `compare.py` | per-metric p50 and tail comparison, circular block bootstrap, A/A noise floor |
| `insights.py` | Chronos Intelligence: deterministic findings |
| `report.py` | `evaluate()`: the single evaluation used by CLI, API and reports; Markdown and JUnit |
| `provenance.py` | sidecar parsing, source classification, integrity verification |
| `db.py` | SQLite store for runs, integrity and gate history |
| `api.py` | FastAPI; caches deterministic evaluations until a run is added or deleted |
| `cli.py` | `chronos` command |
| `demo.py`, `synthetic.py` | demo database: genuine runs plus clearly labelled synthetic scenarios |

Because the CLI, the API and the reports call the same `evaluate()`, the dashboard can never show
a different verdict from the CI gate. A test asserts this.

### Chronos Intelligence

Rules, not a model. Each finding is tagged:

* **fact**: computed from recorded samples (for example "97 % of response time on misses is wake
  latency"; "140 stall episodes over 5 ms, peak 46 ms");
* **hypothesis**: a plausible cause that the data is consistent with but does not prove (for
  example "execution change does not track the workload size change, ×3.00 vs ×4.07");
* **data-quality**: what limits trust (VM, config differences, missing build commit, too few
  samples);
* **recommendation**: the next measurement that would confirm or refute a hypothesis.

Detections include miss bursts against the independence expectation, latency-dominated versus
execution-dominated misses, stall episodes, backlog trend, bimodal execution, heavy tails,
configuration diffs and workload-scaling checks. No external AI service is called and no API key
is needed.

## 4. Dashboard (`host/dashboard`)

React 19, TypeScript, Vite 7 and Tailwind 4, with hand-built SVG charts and no charting library.
Six screens behind a hash router: Overview, Benchmark Explorer, Run Comparison, System
Intelligence, CI Regression Gate and Reports. The signature view is the Train Graph, drawn from
`/api/runs/{id}/timeline` (recorded samples only). See [../DESIGN.md](../DESIGN.md).

## 5. Trust boundaries

* The QNX target runs only the agent and `test_core`. It receives no host data except the binary.
* SSH uses a project key in the git-ignored `vm/keys`; `~/.ssh` is never read or written.
* The API binds to `127.0.0.1` by default and accepts telemetry uploads up to 64 MiB.
* Reports render Markdown without HTML injection.
