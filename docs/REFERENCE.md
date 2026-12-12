# ChronosRT reference: CLI, HTTP API, telemetry, exit codes

## CLI (`chronos`)

Install with `cd host/backend && uv sync`, then run `uv run chronos ...`. A run can be given as
a `.jsonl` path, or as a run ID when `--db` points at a database that holds it.

| Command | Purpose |
|---|---|
| `chronos validate FILE...` | Check telemetry against telemetry-v1 and report problems |
| `chronos summary RUN [--json]` | Percentiles, jitter and misses for one run |
| `chronos verify FILE...` | Re-verify provenance and integrity (hashes, binary identity, source). Exits 1 if any run fails |
| `chronos explain BASELINE [CANDIDATE] [--aa REPEAT] [--json]` | Chronos Intelligence for one run, or for a comparison |
| `chronos report BASELINE [CANDIDATE] [--aa REPEAT] [-o FILE]` | Markdown report |
| `chronos compare BASELINE CANDIDATE [options] [--json] [--fail-on-regression]` | Comparison table; exits non-zero only with `--fail-on-regression` |
| `chronos gate BASELINE CANDIDATE [options] [--aa REPEAT] [--report FILE] [--junit FILE] [--record]` | **CI gate**: always exits with the gate code |
| `chronos --db DB ingest FILE...` | Store runs; `.provenance.txt` sidecars next to the files are verified and stored |
| `chronos --db DB demo [--runs DIR] [--no-synthetic]` | Build a demo database from `runs/` plus three labelled synthetic scenarios, and record five demo gates |
| `chronos --db DB serve [--host 127.0.0.1] [--port 8000]` | Start the HTTP API |

Comparison options (shared by `compare` and `gate`):

| Option | Default | Meaning |
|---|---|---|
| `--percentile` | 99 | tail percentile tested alongside p50 |
| `--threshold-pct` | 10 | minimum relative change to count, in % |
| `--miss-rate-tolerance` | 0 | minimum absolute miss-rate increase, as a fraction (0.02 = 2 pp) |
| `--seed` | 1234 | bootstrap seed (fixed for reproducibility) |
| `--aa` | none | repeat of the baseline: thresholds become max(threshold, 2 × A/A change) |

### Exit codes

| Code | `gate` | `compare --fail-on-regression` |
|---|---|---|
| 0 | PASS: nothing regressed (NO_CHANGE or IMPROVEMENT) | same |
| 1 | FAIL: a metric or the miss rate regressed | same |
| 2 | input error: unreadable file, unknown run, invalid telemetry | same |
| 3 | INCONCLUSIVE: fewer than 30 samples in a run | same |

### CI example (GitHub Actions)

```yaml
- name: Deadline regression gate
  working-directory: host/backend
  run: |
    uv sync
    uv run chronos gate ../../runs/baseline.jsonl ../../runs/candidate.jsonl \
      --aa ../../runs/baseline-repeat.jsonl --report gate.md --junit junit.xml
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: chronos-gate
    path: |
      host/backend/gate.md
      host/backend/junit.xml
```

The JUnit file has one test case per metric plus one for deadline misses, so the CI UI shows
which deadline metric failed.

## HTTP API

`chronos --db DB serve` starts FastAPI on `http://127.0.0.1:8000`. Interactive OpenAPI docs are
served at `/docs`. All responses are JSON unless noted.

| Method & path | Returns |
|---|---|
| `GET /api/health` | `{status, version}` |
| `GET /api/overview` | counts (runs genuine/synthetic, gate verdicts, integrity), `latest` genuine run, `latest_gate`, `latest_genuine_gate`, targets, agent versions, trend, activity |
| `GET /api/runs` | all runs, newest first: metadata, platform, config, build, `source`, `integrity_status`, summary |
| `POST /api/runs` | ingest a telemetry body (`application/x-ndjson`, ≤ 64 MiB); 201, or 400 invalid / 409 duplicate / 413 too large |
| `GET /api/runs/{id}` | one run's metadata and summary |
| `DELETE /api/runs/{id}` | 204 |
| `GET /api/runs/{id}/samples?max_points=2000` | downsampled series (every miss kept) |
| `GET /api/runs/{id}/timeline?start=&count=48&buckets=240` | contiguous window of **recorded** samples (`seq, release_ns, wake_ns, end_ns, latency_ns, exec_ns, response_ns, miss`), plus a whole-run density strip; without `start`, centred on the worst response |
| `GET /api/runs/{id}/histogram?metric=response_ns&bins=40` | histogram with the deadline |
| `GET /api/runs/{id}/insights` | integrity record and Chronos Intelligence findings |
| `GET /api/runs/{id}/report.md` | Markdown run report (attachment) |
| `GET /api/compare?baseline=&candidate=&aa=&percentile=99&threshold_pct=10&miss_rate_tolerance=0` | full evaluation: verdict, reasons, per-metric p50 and tail with CIs and thresholds, miss rate with CI, warnings, noise calibration, integrity of both runs, intelligence, gate `{exit_code, outcome, command}` |
| `GET /api/compare/report.md?...` | the same evaluation as a Markdown report (attachment) |
| `GET /api/gates` | gate history; each gate has `genuine` (both runs are QNX evidence) |
| `GET /api/gates/{id}` | one gate with its stored evaluation |
| `POST /api/gates` | run and record a gate: `{baseline, candidate, aa?, percentile?, threshold_pct?, miss_rate_tolerance?}` |

Evaluations are deterministic (fixed seed) and cached in the API process until a run is added or
deleted.

## Telemetry format (telemetry-v1)

JSON Lines, schema in [`schema/telemetry-v1.schema.json`](../schema/telemetry-v1.schema.json).

```jsonc
{"type":"header","schema_version":1,"agent_version":"0.3.1","run_id":"...","label":"baseline-v4",
 "created_utc":"...",
 "build":{"commit":"63e4a21d76ef","compiler":"12.2.0","target":"qnx"},
 "platform":{"os":"QNX","release":"8.0.0","machine":"x86pc","cpu_count":2,
             "cycles_per_sec":2811893662,"environment":"vm", ...},
 "config":{"engine":"pulse","workload":"cpu","workload_param":20000,"period_ns":1000000,
           "deadline_ns":1000000,"iterations":5000,"warmup":100,"priority":50,"priority_applied":true}}
{"type":"sample","seq":0,"release_ns":120000000,"wake_ns":121730451,"end_ns":121997379,
 "latency_ns":1730451,"exec_ns":266679,"response_ns":1997379,"miss":1,"skipped":0}
...
{"type":"footer","samples":5000,"misses":4171,"skipped_releases":0,"warmup_discarded":100,
 "duration_ns":5124831628,"status":"ok"}
```

Times are ns relative to the run origin. `exec_ns` is converted from `ClockCycles()` on the target after the run. The schema file is authoritative; the sample and footer lines above are from `candidate-v4`. `environment` must be set
truthfully by whoever runs the agent: `hw` for a board, `vm` for a virtual machine.

## Provenance sidecar (`<stamp>-<label>.provenance.txt`)

`key=value` lines written by `scripts/qnx-vm.ps1 bench`: `host_utc`, `environment`,
`vm_platform`, `chronosrt_commit`, `agent_command`, `agent_exit`, `agent_version`,
`agent_build_commit`, `target_ip`, `target_uname`, `jsonl_sha256`, `local_binary_sha256`,
`target_binary_sha256`.

## Agent options (`chronos-agent --help`)

| Option | Meaning |
|---|---|
| `--engine=pulse\|nanosleep` | timer pulse + `MsgReceive` (QNX-native), or `clock_nanosleep(TIMER_ABSTIME)` |
| `--workload=cpu\|mem\|ipc` and `--param=N` | integer loop iterations, KiB touched, or message round trips |
| `--period-us`, `--deadline-us` | period and relative deadline (deadline defaults to the period) |
| `--iterations`, `--warmup` | measured and discarded activations |
| `--priority` | `SCHED_FIFO` priority |
| `--environment=hw\|vm` | **must be truthful**; QNX builds refuse `posix-sim` |
| `--label`, `--out` | run label and output path |
