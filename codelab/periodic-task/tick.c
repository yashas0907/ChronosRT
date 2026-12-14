/* tick.c: a periodic QNX timer that delivers pulses to a channel.
 * Usage: tick [stall_ms]   stall_ms = extra work done once, on the third pulse */
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/siginfo.h>
#include <time.h>

#define TICK_CODE (_PULSE_CODE_MINAVAIL + 1)
#define PERIOD_MS 100
#define PULSES 10

static double now_ms(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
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

    /* 3. Start it: first expiry after one period, then every period. */
    struct itimerspec its = {
        .it_value = {.tv_nsec = PERIOD_MS * 1000000L},
        .it_interval = {.tv_nsec = PERIOD_MS * 1000000L},
    };
    double start = now_ms();
    if (timer_settime(timer, 0, &its, NULL) == -1) die("timer_settime");

    /* 4. Block until each pulse arrives. No polling, no sleeping. */
    for (int n = 1; n <= PULSES; n++) {
        struct _pulse pulse;
        if (MsgReceive(chid, &pulse, sizeof pulse, NULL) == -1) die("MsgReceive");
        if (pulse.code != TICK_CODE) { n--; continue; }

        double t = now_ms() - start;
        printf("pulse %2d received at %6.0f ms\n", n, t);

        if (n == 3 && stall_ms > 0) {
            printf("         ... busy for %.0f ms ...\n", stall_ms);
            while (now_ms() - start < t + stall_ms) { }
        }
    }
    timer_delete(timer);
    return 0;
}
