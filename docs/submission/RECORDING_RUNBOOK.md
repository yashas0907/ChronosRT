# Recording runbook

The exact steps for recording day. The narration is in [DEMO_SCRIPT.md](DEMO_SCRIPT.md), and the timing
budget and expected values are in [REHEARSAL_CHECKLIST.md](REHEARSAL_CHECKLIST.md). Every command below
was run on 12 December 2026 and gave the result shown.

**Status: the video has not been recorded yet.** Budget: 2:50. Hard limit: under 3:00.

## 1. Start everything (about 5 minutes)

Use three PowerShell windows, each opened in the repository root.

**Window A: target and database**

```powershell
.\scripts\qnx-vm.ps1 up
```

```powershell
.\scripts\qnx-vm.ps1 doctor
```

Wait until `doctor` shows `[ok] QNX target` and `[ok] agent on target  matches local build`. The VM
answered within about 5 seconds of `up`. If the agent does not match, run
`.\scripts\qnx-vm.ps1 deploy`.

```powershell
uv run --project host\backend chronos --db data\judge.db demo --no-synthetic
```

Expect 15 QNX runs and three gates: FAIL, PASS, FAIL. On a second run it says `0 added, 15 already present`.

```powershell
uv run --project host\backend chronos --db data\judge.db serve --port 8000
```

Leave it running.

**Window B: dashboard**

```powershell
npm --prefix host\dashboard run dev
```

Leave it running. Open http://localhost:5173 and check that Overview shows **Genuine QNX 15,
Synthetic 0**. Open **Run Comparison** once so the result is cached, then go back to **Overview**.

**Window C: the only terminal on camera** (font 16 pt or larger)

```powershell
cd host\backend
```

Run the four commands in §3 once, so that ↑ recalls them. Then type `cls`.

## 2. OBS settings

| Setting | Value |
|---|---|
| Canvas and output | 1920×1080, 30 fps |
| Format | MKV while recording (it survives a crash), then File → Remux to MP4 |
| Source | Display capture. Windows display scaling at 125 % if text looks small |
| Audio | Microphone only. Turn desktop audio off. No music |
| Windows | Do Not Disturb on; browser full screen (F11), no bookmarks or other tabs |

Record a 10-second test and play it back before the first take.

## 3. Commands on camera

| Scene | Command (Window C, in `host\backend`) | Must show | Measured |
|---|---|---|---|
| 2 | `..\..\scripts\qnx-vm.ps1 test` | `QNX chronos-qnx 8.0.0 … x86_64`, `test_core: all checks passed` | 1.2 s |
| 2 | `Get-Content ..\..\runs\20261206T160604Z-candidate-v4.provenance.txt` | `agent_exit=0`, both binary hashes `569d79d8…` | instant |
| 3 | `uv run chronos verify ..\..\runs\20261206T160604Z-candidate-v4.jsonl` | `VERIFIED-WITH-WARNINGS`, binary identity `pass` | 0.4 s |
| 7 | the gate command below, then `echo $LASTEXITCODE` | `GATE FAIL (REGRESSION) exit=1`, then `1` | 1.7 s |

```powershell
uv run chronos gate ..\..\runs\20261206T160550Z-baseline-v4.jsonl ..\..\runs\20261206T160604Z-candidate-v4.jsonl --aa ..\..\runs\20261206T160557Z-baseline-v4-repeat.jsonl --junit junit.xml
```

**Optional for scene 2, if you have 5 spare seconds:** a real benchmark on QNX, live. It took 5.5 s in
total and ends with a fresh `VERIFIED-WITH-WARNINGS` report.

```powershell
..\..\scripts\qnx-vm.ps1 bench -Label live -AgentArgs '--engine=pulse --workload=cpu --param=20000 --period-us=1000 --deadline-us=1000 --iterations=2000 --warmup=100 --priority=50'
```

## 4. Record in clips

Record each block as its own clip and join them in order. A mistake then costs one clip, not the take.

1. **Clip 1 (scene 1, 20 s):** Overview.
2. **Clip 2 (scenes 2 and 3, 40 s):** Window C. This is the required footage of the project running on
   QNX, so do not cut inside a command.
3. **Clip 3 (scenes 4 to 6, 75 s):** train graph, Run Comparison, findings.
4. **Clip 4 (scenes 7 and 8, 35 s):** the gate command, then the CI Regression Gate screen.

## 5. If something fails

| Problem | Do this |
|---|---|
| `doctor` shows no QNX target | Wait 30 s and retry. Then `.\scripts\qnx-vm.ps1 down`, `up`, `doctor` |
| The VM runs but no IP is found | `.\scripts\qnx-vm.ps1 ip`, then add `-Ip <address>` to the command |
| ssh is refused or times out | Open the VM window in VirtualBox: it should show a QNX login prompt. Restart it with `down` and `up` |
| The VM will not boot at all | Record clips 1, 3 and 4, and record clip 2 later. Clips are independent |
| The VM cannot be recovered before the deadline | Show `runs\20261212T094610Z-test_core-on-qnx.txt` and the provenance file, and say "captured from the QNX target on 12 December". Never present them as live. This is weaker, because the rules ask to see the project working on its target |
| The dashboard fails | Use `docs\images\` and `uv run chronos explain <baseline> <candidate>` |

## 6. After recording

1. Play the exported file once from start to end. Check that it is **under 3:00** and that every spoken
   number matches the screen.
2. Check that no key, token, e-mail address or private notification is visible.
3. Each live `test` or `bench` adds files to `runs\`. Delete the rehearsal copies, or list them in
   `runs\README.md`.
4. Upload to YouTube with visibility **Public**. Open the link in a private window to check it.
5. Put the link in [DEVPOST.md](DEVPOST.md) and on the Devpost form.

Suggested YouTube title: *ChronosRT: deadline regression testing for QNX 8.0 (QNX Global Hackathon 2026)*

Suggested description:

> ChronosRT measures periodic real-time tasks on QNX SDP 8.0, verifies the evidence, and blocks builds
> that regress. Measurements were collected on QNX 8.0 running in VirtualBox on a Windows host with
> Hyper-V, so they are relative evidence only and not hardware real-time performance.
> Source (MIT): https://github.com/yashas0907/ChronosRT
