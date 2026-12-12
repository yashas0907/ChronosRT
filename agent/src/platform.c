/*
 * Platform layer. The QNX branch uses QNX native APIs (ClockCycles, SYSPAGE).
 * The POSIX branch exists only so the agent logic can be exercised off-target;
 * runs produced by it must be labelled environment=posix-sim and are never QNX data.
 */
#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <time.h>
#include <unistd.h>

#if defined(__QNX__)
#include <sys/neutrino.h>
#include <sys/syspage.h>
#endif

uint64_t chronos_now_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

#if defined(__QNX__)

uint64_t chronos_cycles(void) { return ClockCycles(); }

uint64_t chronos_cycles_per_sec(void) { return SYSPAGE_ENTRY(qtime)->cycles_per_sec; }

int chronos_cpu_count(void) { return (int)_syspage_ptr->num_cpu; }

const char *chronos_platform_os(void) { return "QNX"; }

#else /* POSIX simulation: monotonic ns stand in for cycles (1 cycle == 1 ns). */

uint64_t chronos_cycles(void) { return chronos_now_ns(); }

uint64_t chronos_cycles_per_sec(void) { return 1000000000ull; }

int chronos_cpu_count(void)
{
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    return n > 0 ? (int)n : 0;
}

const char *chronos_platform_os(void) { return "POSIX-SIM"; }

#endif

int chronos_set_fifo_priority(int priority)
{
    struct sched_param sp;
    sp.sched_priority = priority;
    return pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
}
