#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>

const char *chronos_engine_name(chronos_engine_t e)
{
    return e == ENGINE_PULSE ? "pulse" : "nanosleep";
}

const char *chronos_workload_name(chronos_workload_t w)
{
    switch (w) {
    case WL_NONE: return "none";
    case WL_CPU: return "cpu";
    case WL_MEM: return "mem";
    case WL_IPC: return "ipc";
    }
    return "unknown";
}

static void usage(FILE *f)
{
    fprintf(f,
        "chronos-agent " CHRONOS_AGENT_VERSION " - periodic deadline measurement agent\n"
        "\n"
        "Options (all --key=value):\n"
        "  --engine=pulse|nanosleep   activation mechanism (default: pulse on QNX)\n"
        "  --workload=none|cpu|mem|ipc\n"
        "  --param=N                  cpu: loop count, mem: KiB, ipc: round trips\n"
        "  --period-us=N              release period in microseconds (default 1000)\n"
        "  --deadline-us=N            relative deadline in microseconds (default = period)\n"
        "  --iterations=N             measured activations (default 1000)\n"
        "  --warmup=N                 discarded activations (default 50)\n"
        "  --priority=N               SCHED_FIFO priority, 0 = unchanged (default 0)\n"
        "  --label=TEXT               free-form run label\n"
        "  --environment=hw|vm|posix-sim|unknown  where this ran (default unknown)\n"
        "  --run-id=TEXT              explicit run id (default generated)\n"
        "  --out=PATH                 JSONL output file, '-' = stdout (default -)\n"
        "  --help\n");
}

static int parse_u64(const char *s, uint64_t *out)
{
    char *end = NULL;
    errno = 0;
    unsigned long long v = strtoull(s, &end, 10);
    if (errno != 0 || end == s || *end != '\0' || s[0] == '-') {
        return -1;
    }
    *out = (uint64_t)v;
    return 0;
}

int chronos_parse_args(int argc, char **argv, chronos_config_t *cfg, FILE *err)
{
    uint64_t deadline_us = 0, period_us = 1000, v;
    memset(cfg, 0, sizeof *cfg);
#if defined(__QNX__)
    cfg->engine = ENGINE_PULSE;
#else
    cfg->engine = ENGINE_NANOSLEEP;
#endif
    cfg->workload = WL_CPU;
    cfg->workload_param = 10000;
    cfg->iterations = 1000;
    cfg->warmup = 50;
    cfg->label = "";
    cfg->environment = "unknown";
    cfg->out_path = "-";

    for (int i = 1; i < argc; i++) {
        const char *a = argv[i];
        const char *eq = strchr(a, '=');
        if (strcmp(a, "--help") == 0 || strcmp(a, "-h") == 0) {
            usage(err);
            return 1;
        }
        if (strncmp(a, "--", 2) != 0 || eq == NULL) {
            fprintf(err, "invalid argument: %s\n", a);
            return -1;
        }
        size_t klen = (size_t)(eq - a - 2);
        const char *key = a + 2;
        const char *val = eq + 1;
#define KEY(name) (klen == strlen(name) && strncmp(key, name, klen) == 0)
        if (KEY("engine")) {
            if (strcmp(val, "pulse") == 0) cfg->engine = ENGINE_PULSE;
            else if (strcmp(val, "nanosleep") == 0) cfg->engine = ENGINE_NANOSLEEP;
            else goto bad;
        } else if (KEY("workload")) {
            if (strcmp(val, "none") == 0) cfg->workload = WL_NONE;
            else if (strcmp(val, "cpu") == 0) cfg->workload = WL_CPU;
            else if (strcmp(val, "mem") == 0) cfg->workload = WL_MEM;
            else if (strcmp(val, "ipc") == 0) cfg->workload = WL_IPC;
            else goto bad;
        } else if (KEY("param")) {
            if (parse_u64(val, &cfg->workload_param)) goto bad;
        } else if (KEY("period-us")) {
            if (parse_u64(val, &period_us)) goto bad;
        } else if (KEY("deadline-us")) {
            if (parse_u64(val, &deadline_us)) goto bad;
        } else if (KEY("iterations")) {
            if (parse_u64(val, &v) || v > 10000000u) goto bad;
            cfg->iterations = (uint32_t)v;
        } else if (KEY("warmup")) {
            if (parse_u64(val, &v) || v > 1000000u) goto bad;
            cfg->warmup = (uint32_t)v;
        } else if (KEY("priority")) {
            if (parse_u64(val, &v) || v > 255u) goto bad;
            cfg->priority = (int)v;
        } else if (KEY("label")) {
            cfg->label = val;
        } else if (KEY("environment")) {
            cfg->environment = val;
        } else if (KEY("run-id")) {
            cfg->run_id = val;
        } else if (KEY("out")) {
            cfg->out_path = val;
        } else {
            fprintf(err, "unknown option: %s\n", a);
            return -1;
        }
#undef KEY
        continue;
bad:
        fprintf(err, "invalid value: %s\n", a);
        return -1;
    }
    cfg->period_ns = period_us * 1000u;
    cfg->deadline_ns = (deadline_us ? deadline_us : period_us) * 1000u;
    return 0;
}

int chronos_validate_config(const chronos_config_t *cfg, char *msg, size_t msglen)
{
    static const char *const envs[] = { "hw", "vm", "posix-sim", "unknown" };
    int env_ok = 0;
    for (size_t i = 0; i < sizeof envs / sizeof envs[0]; i++) {
        if (strcmp(cfg->environment, envs[i]) == 0) env_ok = 1;
    }
    if (!env_ok) {
        snprintf(msg, msglen, "--environment must be hw, vm, posix-sim or unknown");
        return -1;
    }
#if !defined(__QNX__)
    if (strcmp(cfg->environment, "posix-sim") != 0) {
        snprintf(msg, msglen, "non-QNX builds must use --environment=posix-sim");
        return -1;
    }
#else
    if (strcmp(cfg->environment, "posix-sim") == 0) {
        snprintf(msg, msglen, "posix-sim is reserved for non-QNX builds");
        return -1;
    }
#endif
    if (cfg->period_ns < 10000u) {
        snprintf(msg, msglen, "--period-us must be >= 10");
        return -1;
    }
    if (cfg->iterations == 0) {
        snprintf(msg, msglen, "--iterations must be > 0");
        return -1;
    }
    return 0;
}
