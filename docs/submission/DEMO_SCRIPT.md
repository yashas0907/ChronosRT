# Judge demo: 2 min 50 s

Every QNX number shown is from `runs/` (QNX 8.0.0 x86_64 in a VirtualBox VM, agent 0.3.1). Say
"VM, relative evidence" out loud once; never call these real-time hardware numbers.

## Before recording (10 min)

```powershell
cd host\backend      # from the repository root
uv run chronos --db ..\..\data\judge.db demo --no-synthetic      # fresh DB: genuine QNX runs only
uv run chronos --db ..\..\data\judge.db serve --port 8000        # terminal 1, leave running
```

```powershell
npm --prefix host\dashboard run dev   # terminal 2 → http://localhost:5173
```

* Use a database that has never held synthetic runs (`judge.db` above): `--no-synthetic` does not
  remove synthetic runs already stored in an existing database such as `demo.db`.
* Browser at 1440×900, zoom 100 %, dashboard on **Overview**. Open the **Compare** screen once so
  the evaluation is cached (the first comparison takes about 3–4 s).
* Terminal 3 in `host\backend`, font ≥ 16 pt, with the gate command (Scene 7) typed but not run.
* **Required for Scene 2:** the QNX VM running (`.\scripts\qnx-vm.ps1 up`, then `doctor`). The
  hackathon rules ask for footage of the project functioning on its target, so scene 2 runs
  `test_core` on QNX live.
* Each live `test` writes a new genuine `runs\<stamp>-test_core-on-qnx.txt`; keep it and add it to
  `runs\README.md`, or delete the rehearsal copies before committing.
* Hide desktop notifications. No API keys, tokens or SSH keys on screen (`vm\keys` is never shown).

## Run sheet

| Time | Scene | On screen | Narration (say this) |
|---|---|---|---|
| 0:00–0:20 | 1. Problem | README title, or Overview with the red verdict | "A real-time regression doesn't crash. A build gets three times slower in the middle of its work, passes every functional test, and misses deadlines in the field. ChronosRT catches that in CI, on QNX." |
| 0:20–0:45 | 2. QNX target, live | Terminal 3 (in `host\backend`): `..\..\scripts\qnx-vm.ps1 test` (~1.5 s: prints `QNX chronos-qnx 8.0.0 … x86_64`, `test_core: all checks passed`), then `Get-Content ..\..\runs\20261206T160604Z-candidate-v4.provenance.txt` | "This is QNX 8.0 running right now in a VirtualBox VM, and our unit tests just passed on it. The agent runs a periodic task on a QNX timer pulse into MsgReceive, one-shot absolute timer per release. Each benchmark comes back with a provenance record: command, exit code, telemetry hash, and the binary hashed on the target, matching our build." |
| 0:45–1:00 | 3. Ingest and verify | Terminal: `uv run chronos verify ..\..\runs\20261206T160604Z-candidate-v4.jsonl` | "Ingest re-checks all of that every time. Binary identity verified; it's flagged as a VM, so relative evidence only." |
| 1:00–1:30 | 4. Train graph | Dashboard Overview → train graph; press → a few times; click the density strip near the stall | "Each line is one recorded activation: release, wake, end of work. Releases come every millisecond, then the VM stalls and every wake is pushed back up to 46 milliseconds, and the backlog drains. Nothing here is interpolated." |
| 1:30–1:55 | 5. Compare | Run Comparison: baseline-v4 vs candidate-v4 with the A/A repeat | "We test the median and the tail separately with a block bootstrap, because misses come in bursts. And we calibrate on an A/A repeat: two identical runs moved 2.8 points in miss rate, so we raise thresholds to twice the measured noise. Execution median still went up 307 percent. That's a real regression." |
| 1:55–2:15 | 6. Intelligence | Findings panel on the same screen | "Chronos Intelligence is deterministic, offline, no API key. It keeps facts apart from hypotheses: fact, 97 percent of response time on misses is wake latency, not our code. Hypothesis, clearly labelled: the workload grew three times but execution grew four, so part of it is not the workload. And it says which run would settle it." |
| 2:15–2:40 | 7. CI gate | Terminal: run the gate command below, then `echo $LASTEXITCODE` | "In CI it's one command. Same evaluation as the dashboard, so they can't disagree. Regression, exit code 1, with Markdown and JUnit. The build is blocked." |
| 2:40–2:50 | 8. Impact | CI Regression Gate screen | "ChronosRT turns timing from a hunch into evidence: measured on QNX, verified, explained honestly, and enforced in CI." |

Scene 7 command (in `host\backend`):

```powershell
uv run chronos gate ..\..\runs\20261206T160550Z-baseline-v4.jsonl ..\..\runs\20261206T160604Z-candidate-v4.jsonl --aa ..\..\runs\20261206T160557Z-baseline-v4-repeat.jsonl --junit junit.xml
```

Expected: verdict REGRESSION, execution p50 +307.1 %, p99 +161.9 % (threshold 29.7 %), miss rate
85.38 % → 83.42 % treated as noise (tolerance 5.64 pp), exit code **1**.

**Shortcut:** the dashboard's **Start guided tour** walks scenes 4–8 in seven steps; use it if
narrating while clicking is hard.

## Do not say

* "Hard real-time guarantee", "microsecond latency on QNX", or anything that treats the 83 % miss
  rate or the 46 ms stall as a property of QNX. They are properties of this VM under Hyper-V.
* "AI-powered". Intelligence is rule-based and says so.
* That it has run on a board. It has not.

## Fallback recording plan

1. **Record scenes separately** (OBS or Windows Game Bar, 1440×900, 30 fps) and cut them together;
   a single take is not needed.
2. **VM will not boot on the day:** record scene 2 separately on a day it does; the rules expect
   footage of the project running on its target. As a last resort, show the recorded
   `runs\*test_core-on-qnx.txt` and `*.provenance.txt` captures and say "captured from the target on
   6 December"; never present them as live.
3. **Dashboard fails:** use the screenshots in `docs/images/` (overview, train-graph, compare,
   intelligence, gate) and the CLI for scenes 5–7: `uv run chronos explain <baseline> <candidate>`
   prints the same findings.
4. **API slow on first compare:** open Compare once before recording (the result is cached).
5. **Over time:** drop scene 3 (verify) and say it during scene 2.
6. Keep the raw recording; if a number on screen differs from this script, trust the screen and
   re-record the narration.
