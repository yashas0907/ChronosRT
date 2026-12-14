# Demo rehearsal checklist

For [DEMO_SCRIPT.md](DEMO_SCRIPT.md); the recording steps are in
[RECORDING_RUNBOOK.md](RECORDING_RUNBOOK.md). Target: **2:48**, hard limit **3:00**.

## Expected values

| Where | Must show |
|---|---|
| Scene 1, Overview | REGRESSION, exit 1; Genuine QNX **11**, Synthetic **0** |
| Scene 2, `test` | `QNX chronos-qnx 8.0.0 … x86pc x86_64`, `test_core: all checks passed` |
| Scene 2, `bench` | `VERIFIED-WITH-WARNINGS … source=qnx-vm`; binary identity `pass` |
| Scene 3, train graph | candidate-v4, "QNX VM · RELATIVE ONLY" badge |
| Scene 4, comparison | exec p50 +307.1 %, p99 +161.9 % (threshold 29.7 %); misses −1.96 pp, No change |
| Scene 5, findings | execution fact; hypothesis ×3.00 against ×4.07; "Change one factor at a time" |
| Scene 6, gate | `GATE FAIL (REGRESSION) exit=1`; `echo $LASTEXITCODE` prints `1` |
| Scene 7, gate screen | three gates, all marked QNX |

## Each run-through

- [ ] On the train graph by **0:55**, Run Comparison by **1:20**, gate command by **2:12**.
- [ ] The VM warning and "not benchmarking QNX" are both spoken in scene 2.
- [ ] None of the "Do not say" phrases.
- [ ] Nothing secret on screen: no `vm\keys`, no `.env`, no tokens, no notifications.

## After the take

- [ ] The exported file is under 3:00.
- [ ] Every spoken number matches the table above.
- [ ] 1080p MP4 exported; raw recording kept until submissions close.
