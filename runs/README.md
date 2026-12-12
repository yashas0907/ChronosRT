# runs/: genuine target output only

This folder holds files fetched from a QNX target by `scripts/qnx-vm.ps1`:

| File | Contents |
|---|---|
| `<stamp>-<label>.jsonl` | Telemetry written by `chronos-agent` on QNX |
| `<stamp>-<label>.provenance.txt` | The agent command, its exit code, the target's `uname -a`, the file's SHA256, the host time and the ChronosRT commit |
| `<stamp>-<label>.stderr.txt` | The agent's stderr/stdout as seen over ssh |
| `<stamp>-test_core-on-qnx.txt` | Unit-test output captured from the target |
| `<stamp>-target-info.txt` | `uname -a` and `pidin info` from the target |

The commits named in these records (for example `63e4a21d76ef`) belong to the private development
repository. This public repository is a snapshot and does not contain them. The file and binary SHA256
values do not depend on it, and `chronos verify` re-checks the telemetry hash here.

**Rules:**
- Never hand-edit these files, and never add synthetic or host-generated data here. Synthetic test data lives in `host/backend/tests/` and is labelled `synthetic-test`.
- `environment=vm` results are for relative comparison only.

## Index (all from QNX 8.0.0 x86_64 in a VirtualBox 7.2.22 VM on a Hyper-V/NEM host: `environment=vm`)

| Files | Agent | What it shows |
|---|---|---|
| `20261206T154144Z-target-info.txt` | n/a | `uname -a`, `pidin info`, procnto: proves the target is QNX 8.0 |
| `20261206T154211Z-test_core-on-qnx.txt` | 0.1.0 | test_core passed on QNX |
| `20261206T154220Z-smoke` | 0.1.0 | **Flawed (kept as evidence).** The pulse engine mapped pulse #k to release #k, so latency drifted without bound when pulses coalesced |
| `20261206T154255Z-diag-nanosleep` | 0.1.0 | Diagnostic: the nanosleep engine on the same config, used to isolate the pulse-engine flaw |
| `20261206T154607Z-test_core-on-qnx.txt` | 0.2.0 | test_core passed on QNX |
| `20261206T154621Z-smoke-v2`, `154624Z-baseline`, `154635Z-candidate`, `154644Z-ipc` | 0.2.0 | **Flawed (kept as evidence).** Release attribution guessed from wake time; queued pulses produced negative latency. Ingest flags these runs |
| `20261206T155054Z-test_core-on-qnx.txt` | 0.3.0 | test_core passed on QNX |
| `20261206T155106Z-smoke-v3`, `155108Z-baseline-v3`, `155116Z-candidate-v3`, `155123Z-ipc-v3` | 0.3.0 | **Current.** One-shot timer per release: no negative latency, no skipped releases |
| `20261206T155130Z-baseline-nanosleep-v3` | 0.3.0 | The same config as baseline-v3 on the nanosleep engine |
| `20261206T155349Z-period10ms-v3` | 0.3.0 | A 10 ms period, to separate VM timing stalls from engine behaviour |
| `20261206T160550Z-test_core-on-qnx.txt` | 0.3.1 | test_core passed on QNX |
| `20261206T160550Z-baseline-v4`, `160557Z-baseline-v4-repeat`, `160604Z-candidate-v4` | 0.3.1 | **Current, binary-verified.** Build commit embedded; the agent SHA256 on the target matches the local build. Baseline and repeat are an A/A pair (identical binary and config) used to calibrate noise; the candidate triples the workload |
| `20261207T085859Z-test_core-on-qnx.txt` | 0.3.1 (built at `fc70b14`) | Final pre-submission check: binary SHA256 verified on the target after deploy, test_core passed on QNX |
| `20261207T094756Z-test_core-on-qnx.txt` | 0.3.1 (built at `fc70b14`) | Timing check for the live demo scene: test_core passed on QNX in 1.3 s |
| `20261212T094610Z-test_core-on-qnx.txt` | 0.3.1 (built at `fc70b14`) | Final submission check after a fresh VM boot: test_core passed on QNX |

No `.stderr.txt` exists for these runs: the script writes one only when the agent printed something.
