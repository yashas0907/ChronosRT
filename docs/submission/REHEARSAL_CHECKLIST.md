# Demo rehearsal checklist

For [DEMO_SCRIPT.md](DEMO_SCRIPT.md); the exact recording steps are in
[RECORDING_RUNBOOK.md](RECORDING_RUNBOOK.md). Target: **2:50**, hard limit **3:00**. Do at least three timed
run-throughs; record the third as the candidate take.

## Timing budget

Narration estimated at 150 words per minute. The remaining time in each slot is for typing,
clicking and waiting.

| Scene | Slot | Ends by | Narration | Slack | Risk |
|---|---|---|---|---|---|
| 1. Problem | 20 s | 0:20 | ~14 s | 6 s | low |
| 2. QNX target, live | 25 s | 0:45 | ~24 s | **~0 s** | **tightest**: `test` takes ~1.5 s, so start talking as you press Enter; have both commands in history. If over, cut the second sentence |
| 3. Ingest and verify | 15 s | 1:00 | ~8 s | 7 s | `verify` takes ~2 s |
| 4. Train graph | 30 s | 1:30 | ~15 s | 15 s | spend the slack stepping with → and on the stall |
| 5. Compare | 25 s | 1:55 | ~21 s | 4 s | first compare is ~3–4 s if not cached |
| 6. Intelligence | 20 s | 2:15 | ~18 s | 2 s | tight: scroll to findings before speaking |
| 7. CI gate | 25 s | 2:40 | ~10 s | 15 s | `gate` took 1.8 s in the dry run |
| 8. Impact | 10 s | 2:50 | ~7 s | 3 s | — |

**Checkpoints:** be on the train graph by **1:00**, on Run Comparison by **1:30**, typing the gate
command by **2:15**. If you are more than 10 s behind at 1:30, drop scene 3 and fold "verified" into
scene 2.

## Setup (dry-run verified 7 Dec 2026)

- [ ] `cd host\backend`, then `uv run chronos --db ..\..\data\judge.db demo --no-synthetic`. Expect
      `runs: 15 added` and three gates (v3 FAIL, v4 A/A PASS, v4 A/A-calibrated FAIL). Took ~5 s.
- [ ] Terminal 1: `uv run chronos --db ..\..\data\judge.db serve --port 8000`; leave it running.
- [ ] Terminal 2: `npm --prefix host\dashboard run dev`; open http://localhost:5173.
- [ ] Open Run Comparison once (baseline-v4, candidate-v4, A/A baseline-v4-repeat) to warm the cache.
- [ ] QNX VM up: `.\scripts\qnx-vm.ps1 doctor` shows the target and "agent on target" matching.
- [ ] Terminal 3 is an **interactive PowerShell window** in `host\backend`, 16 pt or larger, with
      both scene-2 commands and the scene-7 gate command in history (↑ to recall). A live `test`
      ran in 1.3 s on 7 Dec.
- [ ] After recording, keep or delete the new `runs\*-test_core-on-qnx.txt` files the live runs wrote.
- [ ] Browser 1440×900, zoom 100 %, no bookmarks bar, notifications off, other tabs closed.
- [ ] Nothing secret on screen: no `vm\keys`, no `.env`, no tokens; the desktop and taskbar are clean.

## Expected values (check them on screen during the rehearsal)

| Where | Must show |
|---|---|
| Scene 2, target info | `QNX chronos-qnx 8.0.0 … x86pc x86_64` |
| Scene 2, provenance | `agent_exit=0`, `agent_version=0.3.1`, local and target binary SHA256 both `569d79d8…` |
| Scene 3, verify | `VERIFIED-WITH-WARNINGS … source=qnx-vm`; binary identity `pass` |
| Scene 4, train graph | candidate-v4, worst wake ~46.3 ms, "QNX VM · RELATIVE ONLY" badge |
| Scene 5, compare | REGRESSION; exec p50 +307.1 %, p99 +161.9 %; threshold 29.7 % |
| Scene 6, findings | fact (exec), hypothesis ×3.00 vs ×4.07 (dashed), VM data-quality note |
| Scene 7, gate | `GATE FAIL (REGRESSION) exit=1`; `echo $LASTEXITCODE` prints `1` |
| Scene 8, gate screen | three genuine QNX gates |

## Per run-through

- [ ] Stopwatch running from the first word.
- [ ] Note the actual time at each checkpoint (1:00, 1:30, 2:15) and the total.
- [ ] Say "VM, relative evidence" at least once (scene 2 or 4).
- [ ] None of the "Do not say" phrases (hard real-time, AI-powered, tested on hardware).
- [ ] Mouse moves are slow and deliberate; pause half a second on each number you name.

## After the take

- [ ] Total under 3:00 in the exported file, not just the stopwatch.
- [ ] Audio level consistent; no notification sounds.
- [ ] Every number spoken matches the "Expected values" table.
- [ ] Export 1080p MP4; keep the raw recording until the submission closes.
