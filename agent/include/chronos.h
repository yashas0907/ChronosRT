/*
 * ChronosRT measurement agent - shared declarations.
 *
 * Timing model
 *   - Releases are scheduled on CLOCK_MONOTONIC (absolute times).
 *   - wake/end timestamps are CLOCK_MONOTONIC nanoseconds, so they share the
 *     timer's time base and latency = wake - release is meaningful.
 *   - Workload execution time is measured with the free-running cycle counter
 *     (ClockCycles() on QNX) and converted to ns with cycles_per_sec.
 *   - Nothing in the measurement loop allocates, prints, or performs I/O.
 */
#ifndef CHRONOS_H
#define CHRONOS_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#define CHRONOS_AGENT_VERSION "0.3.1"

/* Injected by the Makefile (git rev-parse); "unknown" when built outside git. */
#ifndef CHRONOS_BUILD_COMMIT
#define CHRONOS_BUILD_COMMIT "unknown"
#endif
#define CHRONOS_SCHEMA_VERSION 1

/* ---------- time conversion (pure, unit-tested) ---------- */
uint64_t chronos_cycles_to_ns(uint64_t cycles, uint64_t cycles_per_sec);

/* ---------- platform layer ---------- */
uint64_t chronos_now_ns(void);          /* CLOCK_MONOTONIC in ns */
uint64_t chronos_cycles(void);          /* ClockCycles() on QNX */
uint64_t chronos_cycles_per_sec(void);  /* SYSPAGE qtime->cycles_per_sec on QNX */
int chronos_cpu_count(void);
int chronos_set_fifo_priority(int priority); /* 0 on success, errno otherwise */
const char *chronos_platform_os(void);

/* ---------- configuration ---------- */
typedef enum { ENGINE_PULSE = 0, ENGINE_NANOSLEEP = 1 } chronos_engine_t;
typedef enum { WL_NONE = 0, WL_CPU, WL_MEM, WL_IPC } chronos_workload_t;

typedef struct {
    chronos_engine_t engine;
    chronos_workload_t workload;
    uint64_t workload_param;   /* cpu: loop iterations; mem: KiB touched; ipc: round trips */
    uint64_t period_ns;
    uint64_t deadline_ns;
    uint32_t iterations;       /* measured activations (after warmup) */
    uint32_t warmup;           /* activations executed but discarded */
    int priority;              /* SCHED_FIFO priority; 0 = leave unchanged */
    const char *label;
    const char *environment;   /* hw | vm | posix-sim | unknown */
    const char *out_path;      /* NULL or "-" = stdout */
    const char *run_id;        /* NULL = generated */
} chronos_config_t;

const char *chronos_engine_name(chronos_engine_t e);
const char *chronos_workload_name(chronos_workload_t w);
/* Parse argv into cfg. Returns 0 on success, 1 if help was printed, -1 on error. */
int chronos_parse_args(int argc, char **argv, chronos_config_t *cfg, FILE *err);
int chronos_validate_config(const chronos_config_t *cfg, char *msg, size_t msglen);

/* ---------- samples ---------- */
typedef struct {
    uint64_t release_ns;   /* relative to run origin */
    uint64_t wake_ns;
    uint64_t end_ns;
    uint64_t exec_cycles;
    uint32_t skipped;      /* releases before this one that got no activation (pulse coalescing) */
} chronos_sample_t;

typedef struct {
    chronos_sample_t *samples; /* preallocated: warmup + iterations entries */
    uint32_t capacity;
    uint32_t count;            /* entries written (including warmup) */
    uint64_t origin_ns;        /* absolute CLOCK_MONOTONIC origin */
    uint64_t cycles_per_sec;
    int priority_applied;
    int error;                 /* 0 or errno-like code */
    char error_msg[160];
} chronos_run_t;

/* ---------- workloads ---------- */
int chronos_workload_init(const chronos_config_t *cfg, char *msg, size_t msglen);
void chronos_workload_run(const chronos_config_t *cfg);
void chronos_workload_fini(void);

/* ---------- engine ---------- */
int chronos_run_engine(const chronos_config_t *cfg, chronos_run_t *run);

/* ---------- output ---------- */
void chronos_json_escape(FILE *f, const char *s);
int chronos_emit_jsonl(FILE *f, const chronos_config_t *cfg, const chronos_run_t *run);

#endif /* CHRONOS_H */
