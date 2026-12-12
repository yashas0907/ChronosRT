/*
 * Periodic activation engines.
 *
 *  pulse     (QNX only): timer_create(CLOCK_MONOTONIC) delivering a SIGEV_PULSE
 *            to a private channel; the measuring thread blocks in MsgReceive().
 *  nanosleep (QNX + POSIX): clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME).
 *
 * Release k is defined as origin + lead + k * period on CLOCK_MONOTONIC.
 * If an activation overruns, later releases are NOT skipped: the backlog shows
 * up as growing latency and deadline misses, which is what we want to measure.
 */
#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <errno.h>
#include <signal.h>
#include <string.h>
#include <time.h>

#if defined(__QNX__)
#include <sys/neutrino.h>
#include <sys/siginfo.h>
#endif

#define CHRONOS_LEAD_NS 20000000ull /* first release 20 ms after origin */
#define CHRONOS_PULSE_CODE (_PULSE_CODE_MINAVAIL + 1)

static void ns_to_timespec(uint64_t ns, struct timespec *ts)
{
    ts->tv_sec = (time_t)(ns / 1000000000ull);
    ts->tv_nsec = (long)(ns % 1000000000ull);
}

static void set_error(chronos_run_t *run, int err, const char *what)
{
    run->error = err ? err : -1;
    snprintf(run->error_msg, sizeof run->error_msg, "%s: %s", what, strerror(err));
}

/* The measured body: identical for every engine. No I/O, no allocation. */
static inline void measure_once(const chronos_config_t *cfg, chronos_run_t *run, uint64_t release_abs)
{
    chronos_sample_t *s = &run->samples[run->count];
    uint64_t wake = chronos_now_ns();
    uint64_t c0 = chronos_cycles();
    chronos_workload_run(cfg);
    uint64_t c1 = chronos_cycles();
    uint64_t end = chronos_now_ns();
    s->release_ns = release_abs - run->origin_ns;
    s->wake_ns = wake - run->origin_ns;
    s->end_ns = end - run->origin_ns;
    s->exec_cycles = c1 - c0;
    run->count++;
}

static int engine_nanosleep(const chronos_config_t *cfg, chronos_run_t *run)
{
    uint64_t first = run->origin_ns + CHRONOS_LEAD_NS;
    for (uint32_t k = 0; k < run->capacity; k++) {
        uint64_t release = first + (uint64_t)k * cfg->period_ns;
        struct timespec ts;
        ns_to_timespec(release, &ts);
        int rc;
        do {
            rc = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL);
        } while (rc == EINTR);
        if (rc != 0) {
            set_error(run, rc, "clock_nanosleep");
            return -1;
        }
        run->samples[run->count].skipped = 0; /* nanosleep never coalesces: late releases run late */
        measure_once(cfg, run, release);
    }
    return 0;
}

#if defined(__QNX__)
static int engine_pulse(const chronos_config_t *cfg, chronos_run_t *run)
{
    int rc = -1;
    timer_t tid;
    int have_timer = 0;
    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (chid == -1) {
        set_error(run, errno, "ChannelCreate");
        return -1;
    }
    int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        set_error(run, errno, "ConnectAttach");
        ChannelDestroy(chid);
        return -1;
    }

    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, CHRONOS_PULSE_CODE, 0);
    if (timer_create(CLOCK_MONOTONIC, &ev, &tid) == -1) {
        set_error(run, errno, "timer_create");
        goto out;
    }
    have_timer = 1;

    /*
     * One-shot absolute timer, re-armed for each release.
     *
     * A periodic timer (it_interval = period) was tried first and real QNX runs in
     * a VirtualBox VM showed why it is unsuitable for per-release attribution:
     * after a late timer interrupt / VM stall, the due expirations sometimes
     * arrive as ONE pulse and sometimes as a burst of queued pulses, and a pulse
     * carries nothing that says which release it belongs to. Agent 0.1.0 mapped
     * pulse #k to release #k (unbounded drift); 0.2.0 guessed from wake time
     * (negative latencies when the backlog arrived as a burst).
     *
     * Arming exactly one expiration at a time makes the mapping unambiguous:
     * the pulse received after arming release k IS release k. If release k is
     * already in the past (we are running late), the timer fires immediately and
     * the lateness shows up as latency - the same catch-up semantics as the
     * nanosleep engine. Arming happens outside the measured interval.
     */
    uint64_t first = run->origin_ns + CHRONOS_LEAD_NS;
    for (uint32_t k = 0; k < run->capacity; k++) {
        uint64_t release = first + (uint64_t)k * cfg->period_ns;
        struct itimerspec its;
        memset(&its, 0, sizeof its);
        ns_to_timespec(release, &its.it_value); /* it_interval = 0: one-shot */
        if (timer_settime(tid, TIMER_ABSTIME, &its, NULL) == -1) {
            set_error(run, errno, "timer_settime");
            goto out;
        }
        for (;;) {
            struct _pulse pulse;
            rcvid_t rcvid = MsgReceive(chid, &pulse, sizeof pulse, NULL);
            if (rcvid == -1) {
                if (errno == EINTR) {
                    continue;
                }
                set_error(run, errno, "MsgReceive");
                goto out;
            }
            if (rcvid == 0 && pulse.code == CHRONOS_PULSE_CODE) {
                break;
            }
            /* anything else on a private channel is unexpected; ignore it */
        }
        run->samples[run->count].skipped = 0; /* one pulse per armed release: nothing can be skipped */
        measure_once(cfg, run, release);
    }
    rc = 0;
out:
    if (have_timer) {
        timer_delete(tid);
    }
    ConnectDetach(coid);
    ChannelDestroy(chid);
    return rc;
}
#endif

int chronos_run_engine(const chronos_config_t *cfg, chronos_run_t *run)
{
    run->count = 0;
    run->error = 0;
    run->error_msg[0] = '\0';
    run->cycles_per_sec = chronos_cycles_per_sec();
    run->origin_ns = chronos_now_ns();

    switch (cfg->engine) {
    case ENGINE_NANOSLEEP:
        return engine_nanosleep(cfg, run);
    case ENGINE_PULSE:
#if defined(__QNX__)
        return engine_pulse(cfg, run);
#else
        set_error(run, ENOTSUP, "pulse engine requires QNX");
        return -1;
#endif
    }
    set_error(run, EINVAL, "engine");
    return -1;
}
