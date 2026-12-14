# Write a real-time periodic task on QNX 8.0, and fail the build when it misses a deadline

Most real-time software is a loop: wake up every few milliseconds, do some work, finish before the next
wake-up. In this codelab you write that loop in C on QNX 8.0. You will break it, see why the obvious version
cannot tell you what went wrong, fix it, and turn it into a check that can fail a CI build.

| | |
|---|---|
| **Level** | Intermediate: you can read C and use a terminal |
| **Time** | About 35 minutes, once you have a QNX 8.0 target running |
| **Target** | Any QNX 8.0 system you can reach over SSH |

**You will learn how to**

1. receive timer events as QNX **pulses** with `timer_create()` and `MsgReceive()`
2. see why counting pulses goes wrong as soon as your task runs late
3. fix it with a **one-shot absolute timer**, so every wake-up belongs to a known release
4. give the task a deadline and a real-time priority
5. return an exit code, so a script or CI job can stop a slow build

## 1. Set up (5 min)

You need:

- **QNX SDP 8.0** on your computer. If you don't have a licence, follow
  [Get a Free Non-Commercial QNX 8.0 License](https://qnx.github.io/codelabs/get-non-commercial-qnx-license/index.html).
- **A QNX 8.0 target with SSH.** No hardware? Run one in QEMU on
  [Ubuntu](https://qnx.github.io/codelabs/setup-qsti-qemu-on-ubuntu/index.html) or
  [Windows with WSL](https://qnx.github.io/codelabs/qsti-qemu-on-wsl/index.html).

Get the code:

```bash
git clone https://github.com/yashas0907/ChronosRT.git
cd ChronosRT/codelab/periodic-task
```

Load the QNX environment, using the path where you installed the SDP:

```bash
source ~/qnx800/qnxsdp-env.sh
```

In the Windows Command Prompt, run `%USERPROFILE%\qnx800\qnxsdp-env.bat` instead.

Now ask the target which CPU it has. Replace the address with your own:

```bash
ssh root@192.168.1.50 "uname -p"
```

| It prints | Use this compiler option |
|---|---|
| `x86_64` | `-Vgcc_ntox86_64` |
| a name starting with `aarch64` (Raspberry Pi) | `-Vgcc_ntoaarch64le` |

The commands below use `x86_64`.

## 2. Wake up every 100 ms (8 min)

QNX threads talk by passing messages. A **pulse** is the smallest kind: a tiny message that the sender never
waits for. A timer can send one each time it expires, so your task can simply block until it is time to work.

```text
timer expires  →  pulse  →  channel  →  MsgReceive() returns  →  your work
```

Open [`tick.c`](tick.c). First it creates a channel, and a connection that the timer will send to:

```c
int chid = ChannelCreate(_NTO_CHF_PRIVATE);
int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
```

Then it creates a timer whose event is a pulse on that connection:

```c
SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, TICK_CODE, 0);
timer_create(CLOCK_MONOTONIC, &ev, &timer);
```

`CLOCK_MONOTONIC` never jumps, even if someone changes the date. Always use it for periodic work.

Finally it starts the timer, with an interval so that it repeats, and waits:

```c
.it_value    = {.tv_nsec = PERIOD_MS * 1000000L},   /* first expiry */
.it_interval = {.tv_nsec = PERIOD_MS * 1000000L},   /* then every period */
```

Build it, copy it to the target and run it:

```bash
qcc -Vgcc_ntox86_64 -Wall -O2 -o tick tick.c
scp tick root@192.168.1.50:/tmp/
ssh root@192.168.1.50 "chmod +x /tmp/tick && /tmp/tick"
```

**Check:** you get ten pulses, roughly 100 ms apart. Your numbers will differ a little.

```text
pulse  1 received at    102 ms
pulse  2 received at    203 ms
pulse  3 received at    312 ms
...
pulse 10 received at   1003 ms
```

It looks finished. It isn't.

## 3. Make it late (5 min)

Real tasks are sometimes held up. Pass `350`, and the program stays busy for an extra 350 ms after pulse 3.
Run it **three or four times**:

```bash
ssh root@192.168.1.50 "/tmp/tick 350"
```

Here are two runs of the same program on the same target:

```text
run 1                                  run 2
pulse  3 received at    302 ms         pulse  3 received at    303 ms
         ... busy for 350 ms ...                ... busy for 350 ms ...
pulse  4 received at    658 ms         pulse  4 received at    653 ms
pulse  5 received at    762 ms         pulse  5 received at    653 ms
pulse  6 received at    858 ms         pulse  6 received at    656 ms
pulse  7 received at    958 ms         pulse  7 received at    702 ms
```

While the program was busy, the ticks for 400, 500 and 600 ms came due. In run 2 they were all waiting as a
burst. In run 1 only one was, and every later pulse is numbered wrong: pulse 7 arrives at 958 ms, not 700 ms.

Your target may always behave like run 2, or like run 1. The lesson is the same either way:

> **A pulse says "the timer expired". It does not say which expiry it was.**
> If you count pulses to work out how late you are, one stall can make every later answer wrong.

You can't ask the timer either. `timer_getoverrun()` counts missed expirations for signals only,
[not for pulses](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_getoverrun.html).

## 4. Give every wake-up an identity (7 min)

The fix is small: don't let the timer repeat. Arm it for **one** release, at an **absolute** time, and arm the
next one only after that pulse arrives. With one expiry outstanding, there is nothing to mix up.

Open [`release.c`](release.c). This is the part that changed:

```c
uint64_t due = start + n * PERIOD_MS * 1000000ull;
struct itimerspec its = {
    .it_value = {.tv_sec = due / 1000000000ull, .tv_nsec = due % 1000000000ull},
};                                                    /* no it_interval: one shot */
timer_settime(timer, TIMER_ABSTIME, &its, NULL);
```

Two details make it work:

- **`due` comes from `start`, not from "now".** Being late once does not push back every later release.
- **A time in the past is fine.** With `TIMER_ABSTIME`, QNX
  [delivers the expiry immediately](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_settime.html),
  so a late task catches up without skipping a release.

Run it with the same stall:

```bash
qcc -Vgcc_ntox86_64 -Wall -O2 -o release release.c
scp release root@192.168.1.50:/tmp/
ssh root@192.168.1.50 "chmod +x /tmp/release && /tmp/release 350"
```

**Check:** releases 4, 5 and 6 are late, each by 100 ms less than the one before. Release 7 is back on time.

```text
release  3 due at   300 ms, received at   302 ms, late by    2 ms
         ... busy for 350 ms ...
release  4 due at   400 ms, received at   652 ms, late by  252 ms
release  5 due at   500 ms, received at   652 ms, late by  152 ms
release  6 due at   600 ms, received at   652 ms, late by   52 ms
release  7 due at   700 ms, received at   703 ms, late by    3 ms
```

Run it again: the pattern stays the same. This picture is drawn from the runs shown above:

![After a 350 ms stall, two runs of tick number their pulses differently, while release keeps each number on its due time or shows how late it was](stall.svg)

<details>
<summary><b>Quick question:</b> why not use a relative timer of 100 ms at the end of each loop?</summary>

Each cycle would then take 100 ms **plus** the time spent working, so the task drifts later and later. Absolute
times keep the schedule fixed, whatever the work takes.
</details>

## 5. Add a deadline and a priority (7 min)

Now that each wake-up belongs to a release, "did I finish in time?" has an exact answer.
[`control_loop.c`](control_loop.c) uses the same timer and adds four things a real control loop needs.

**A real-time priority.** With `SCHED_FIFO`, the thread runs until it blocks or a higher-priority thread needs
the CPU:

```c
struct sched_param sp = {.sched_priority = 50};
pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
```

**Three timestamps per cycle,** written to memory that was allocated and touched before the loop started:

```c
s[k].release = release;      /* when it should have started */
s[k].wake = now_ns();        /* when it did start */
do_work(work_ms * MS);       /* your control law goes here */
s[k].end = now_ns();         /* when it finished */
```

**No printing inside the loop.** `printf()` can block for an unknown time. Record first, report at the end.

**A deadline.** Each cycle must finish before the next release. The clock starts when the cycle was *due*, not
when it woke up, so a late wake-up counts too:

```c
uint64_t response = s[k].end - s[k].release;
if (response > period) misses++;
```

Build it, then run 50 cycles with a 100 ms period and 20 ms of work:

```bash
qcc -Vgcc_ntox86_64 -Wall -O2 -o control_loop control_loop.c
scp control_loop root@192.168.1.50:/tmp/
ssh root@192.168.1.50 "chmod +x /tmp/control_loop && /tmp/control_loop 100 20 50"
```

**Check:** it passes.

```text
period 100 ms, work 20 ms, 50 cycles
deadline misses: 0 (allowed 0)
worst response: 40.1 ms
PASS
```

Now pretend that a library update made the work slower: 120 ms of work in a 100 ms period.

```bash
ssh root@192.168.1.50 "/tmp/control_loop 100 120 20"
```

```text
period 100 ms, work 120 ms, 20 cycles
deadline misses: 20 (allowed 0)
first miss: cycle 0
worst response: 505.4 ms
FAIL
```

> **On a single-CPU target, keep the cycle count low here.** This task never gets to rest, so at priority 50 it
> can hold off everything below it, including your SSH session, until it ends.

<details>
<summary><b>Quick question:</b> the work takes 120 ms, so why is the worst response about 500 ms?</summary>

Each cycle takes 20 ms longer than the period, so each one starts 20 ms later than the one before. By the last
of 20 cycles the task is 19 × 20 = 380 ms behind, and 380 + 120 = 500 ms. A functional test would still pass,
because every result is correct. It is just too late.
</details>

## 6. Fail the build (3 min)

`control_loop` exits with `0` when it meets its deadlines and `1` when it misses too many. `ssh` passes that
exit code back to your computer. [`check.sh`](check.sh) uses this: it finds the target's CPU, builds, copies and
runs.

```bash
chmod +x check.sh
./check.sh root@192.168.1.50 100 20 50;  echo "exit code: $?"
./check.sh root@192.168.1.50 100 120 20; echo "exit code: $?"
```

**Check:** the first ends with `exit code: 0` and the second with `exit code: 1`.

| Exit code | Meaning |
|---|---|
| `0` | Deadlines met |
| `1` | Too many misses |
| `2` | `control_loop` had an error, such as a bad argument |
| `3` | Setup, build, copy or SSH failed |

Keeping `3` separate matters: an unplugged board should never look like a timing bug. CI systems stop on any
non-zero exit code, so you can run `check.sh` as a build step on any machine that has the SDP and can reach the
target. For unattended runs, set up an SSH key so it never asks for a password.

## 7. Make it yours

You now have a periodic task that knows its releases, its deadlines and its result. Next, try to:

- **Use your own code.** Replace `do_work()` with a real function from your project.
- **Find your limit.** Raise `WORK_MS` step by step until the check fails. That is your margin.
- **Shorten the period.** Deadlines get harder to meet as the period shrinks, especially in a virtual machine.
- **Compare two builds.** Pass or fail only tells you when the margin is gone. To catch a build that got slower
  but still passes, compare it with a baseline. [ChronosRT](../../README.md), the project this codelab comes
  from, does that with the same timer design.

## If something goes wrong

| You see | Try this |
|---|---|
| `cannot execute - Permission denied` | Run the `chmod +x` step. Copying from Windows can drop the execute permission. |
| `qcc` is not found | Load the QNX environment again. It only applies to the current terminal. |
| `Corrupted MAC on input` from `ssh` on Windows | Add `-c aes128-ctr -o MACs=hmac-sha2-256` to `ssh` and `scp`. |
| A few misses with 20 ms of work | Probably a busy virtual machine. Use a longer period, such as `200 40 25`, or allow some with the fourth argument. |

## About the numbers

The output shown here comes from these programs running on QNX 8.0 (x86_64) in a VirtualBox virtual machine on
Windows. The timings describe these example programs in that virtual machine. They are not a measure of QNX
performance, and a virtual machine can't prove that a real device meets its deadlines. For that, run the check
on your hardware.

The code also builds for `aarch64le`, but it has not been run on a Raspberry Pi.

**Reference:** [`timer_create()`](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_create.html) ·
[`timer_settime()`](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_settime.html) ·
[`pthread_setschedparam()`](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_setschedparam.html)
