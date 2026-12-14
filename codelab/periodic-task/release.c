/* release.c: tick.c with one change. The timer is armed for one release at a
 * time, at an absolute time, so every pulse belongs to a known release.
 * Usage: release [stall_ms]   stall_ms = extra work done once, on release 3 */
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/siginfo.h>
#include <time.h>

#define TICK_CODE (_PULSE_CODE_MINAVAIL + 1)
#define PERIOD_MS 100
#define RELEASES 10

static uint64_t now_ns(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (uint64_t)t.tv_sec * 1000000000ull + (uint64_t)t.tv_nsec;
}

static void die(const char *what)
{
    fprintf(stderr, "%s: %s\n", what, strerror(errno));
    exit(2);
}

int main(int argc, char **argv)
{
    double stall_ms = argc > 1 ? atof(argv[1]) : 0;

    /* 1. A channel to receive on, and a connection to it for the timer to use. */
    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (chid == -1) die("ChannelCreate");
    int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) die("ConnectAttach");

    /* 2. A timer whose event is a pulse on that connection. */
    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, TICK_CODE, 0);
    timer_t timer;
    if (timer_create(CLOCK_MONOTONIC, &ev, &timer) == -1) die("timer_create");

    uint64_t start = now_ns();
    for (int n = 1; n <= RELEASES; n++) {
        /* 3. Arm one expiry, at the absolute time of release n. */
        uint64_t due = start + n * PERIOD_MS * 1000000ull;
        struct itimerspec its = {
            .it_value = {.tv_sec = due / 1000000000ull, .tv_nsec = due % 1000000000ull},
        };
        if (timer_settime(timer, TIMER_ABSTIME, &its, NULL) == -1) die("timer_settime");

        /* 4. Block until it arrives. */
        struct _pulse pulse;
        do {
            if (MsgReceive(chid, &pulse, sizeof pulse, NULL) == -1) die("MsgReceive");
        } while (pulse.code != TICK_CODE);

        double t = (now_ns() - start) / 1e6;
        printf("release %2d due at %5d ms, received at %5.0f ms, late by %4.0f ms\n",
               n, n * PERIOD_MS, t, t - n * PERIOD_MS);

        if (n == 3 && stall_ms > 0) {
            printf("         ... busy for %.0f ms ...\n", stall_ms);
            while ((now_ns() - start) / 1e6 < t + stall_ms) { }
        }
    }
    timer_delete(timer);
    return 0;
}
