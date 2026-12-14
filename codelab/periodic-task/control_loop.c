/* control_loop.c: a periodic task that knows its deadlines.
 * Usage: control_loop PERIOD_MS WORK_MS CYCLES [MAX_MISSES]
 * Deadline = the next release. Exit: 0 = ok, 1 = too many misses, 2 = error. */
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/siginfo.h>
#include <time.h>

#define RELEASE_CODE (_PULSE_CODE_MINAVAIL + 1)
#define PRIORITY 50
#define MS 1000000ull

struct sample { uint64_t release, wake, end; };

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

/* Stands in for your control law: keeps the CPU busy for `ns`. */
static void do_work(uint64_t ns)
{
    uint64_t start = now_ns();
    while (now_ns() - start < ns) { }
}

int main(int argc, char **argv)
{
    if (argc < 4) {
        fprintf(stderr, "usage: control_loop PERIOD_MS WORK_MS CYCLES [MAX_MISSES]\n");
        return 2;
    }
    int period_ms = atoi(argv[1]), work_ms = atoi(argv[2]), cycles = atoi(argv[3]);
    int max_misses = argc > 4 ? atoi(argv[4]) : 0;
    if (period_ms < 1 || work_ms < 0 || cycles < 1 || max_misses < 0) {
        fprintf(stderr, "arguments out of range\n");
        return 2;
    }
    uint64_t period = period_ms * MS;

    /* Allocate and touch the buffer now, so the loop never allocates or prints. */
    struct sample *s = malloc(cycles * sizeof *s);
    if (!s) die("malloc");
    memset(s, 0, cycles * sizeof *s);

    /* Real-time priority: run before any lower-priority thread. */
    struct sched_param sp = {.sched_priority = PRIORITY};
    errno = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (errno) die("pthread_setschedparam");

    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (chid == -1) die("ChannelCreate");
    int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) die("ConnectAttach");
    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, RELEASE_CODE, 0);
    timer_t timer;
    if (timer_create(CLOCK_MONOTONIC, &ev, &timer) == -1) die("timer_create");

    uint64_t first = now_ns() + period;
    for (int k = 0; k < cycles; k++) {
        /* Arm exactly one expiry, at the absolute time of release k. */
        uint64_t release = first + k * period;
        struct itimerspec its = {
            .it_value = {.tv_sec = release / 1000000000ull, .tv_nsec = release % 1000000000ull},
        };
        if (timer_settime(timer, TIMER_ABSTIME, &its, NULL) == -1) die("timer_settime");

        struct _pulse pulse;
        do {
            if (MsgReceive(chid, &pulse, sizeof pulse, NULL) == -1) die("MsgReceive");
        } while (pulse.code != RELEASE_CODE);

        s[k].release = release;
        s[k].wake = now_ns();
        do_work(work_ms * MS);
        s[k].end = now_ns();
    }
    timer_delete(timer);

    /* Only now, outside the loop, do the slow things. */
    int misses = 0, first_miss = -1;
    uint64_t worst = 0;
    for (int k = 0; k < cycles; k++) {
        uint64_t response = s[k].end - s[k].release;
        if (response > worst) worst = response;
        if (response > period) {
            if (first_miss < 0) first_miss = k;
            misses++;
        }
    }
    printf("period %d ms, work %d ms, %d cycles\n", period_ms, work_ms, cycles);
    printf("deadline misses: %d (allowed %d)\n", misses, max_misses);
    if (first_miss >= 0) printf("first miss: cycle %d\n", first_miss);
    printf("worst response: %.1f ms\n", worst / 1e6);
    printf("%s\n", misses > max_misses ? "FAIL" : "PASS");
    free(s);
    return misses > max_misses ? 1 : 0;
}
