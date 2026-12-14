# Judge demo: 2 min 48 s

Every number shown is from `runs/`: our own benchmark task on QNX 8.0.0 x86_64 in a VirtualBox VM, agent
0.3.1. Setup and recording steps are in [RECORDING_RUNBOOK.md](RECORDING_RUNBOOK.md).

## Run sheet

| Time | Scene | On screen | Narration (say this) |
|---|---|---|---|
| 0:00–0:18 | 1. Problem | Dashboard **Overview**, red verdict | "A real-time regression doesn't crash. The build passes every functional test. It just takes longer, and eats the margin before the deadline. ChronosRT measures a periodic task on QNX 8.0 and gates the build on the evidence." |
| 0:18–0:55 | 2. QNX, live | Terminal: `test`, then `bench` | "This is QNX 8.0, running now in a virtual machine. First, our agent's unit tests pass on the target. Now a live benchmark of our own task: two thousand activations, released by a timer pulse, received with MsgReceive, and timed with ClockCycles. It refuses to run unless the binary on QNX matches our build. Back on the host, it re-checks the telemetry hash, exit code and target identity. One warning: it's a VM, so we only compare our own builds. We don't claim hardware timing, and we're not benchmarking QNX." |
| 0:55–1:20 | 3. Train graph | Overview, scroll to the train graph; press → a few times | "Each line is one recorded activation of our task: timer release, thread wake, end of work. Releases come every millisecond. Here our task is held up in the virtual machine, its wakes are pushed back, and you can watch the backlog drain. Nothing is interpolated." |
| 1:20–1:50 | 4. Compare | **Run Comparison** | "This candidate does three times the work. We test the median and the tail separately, with a block bootstrap, because misses come in bursts. Two identical runs already differ by 2.8 points in miss rate, so thresholds rise to twice the measured noise. Median execution is up 307 percent: a real regression. Misses moved two points, inside the noise, so they aren't blamed." |
| 1:50–2:12 | 5. Findings | Same screen, **Why it changed** | "Chronos Intelligence is rule-based and offline. It separates facts from hypotheses. The work tripled, but execution quadrupled, so it flags that the workload alone doesn't explain it, and recommends changing one factor at a time." |
| 2:12–2:35 | 6. Gate | Terminal: gate command, then `echo $LASTEXITCODE` | "In CI it's one command, with the same evaluation as the dashboard. Regression. Exit code one, with a JUnit report. Our GitHub workflow re-runs this gate on the recorded QNX runs at every push." |
| 2:35–2:48 | 7. Close | **CI Regression Gate** screen | "ChronosRT turns timing from a hunch into evidence: measured on QNX, verified, explained, and enforced before the build ships." |

## Do not say

* "Hard real-time guarantee", or anything that presents the miss rate or the late wake-ups as a property of
  QNX. They describe our task in this VM.
* Anything that compares QNX, its timers, scheduler or message passing with something else.
* "AI-powered". Chronos Intelligence is rule-based.
* That it has run on a physical board. It has not.

If a number on screen differs from this script, trust the screen and re-record the narration.
