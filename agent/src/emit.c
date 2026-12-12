/* JSONL serialisation. Runs only after the measurement loop has finished. */
#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <inttypes.h>
#include <string.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

void chronos_json_escape(FILE *f, const char *s)
{
    fputc('"', f);
    for (const unsigned char *p = (const unsigned char *)s; p && *p; p++) {
        switch (*p) {
        case '"': fputs("\\\"", f); break;
        case '\\': fputs("\\\\", f); break;
        case '\n': fputs("\\n", f); break;
        case '\r': fputs("\\r", f); break;
        case '\t': fputs("\\t", f); break;
        default:
            if (*p < 0x20) fprintf(f, "\\u%04x", *p);
            else fputc(*p, f);
        }
    }
    fputc('"', f);
}

static void kv_str(FILE *f, const char *k, const char *v, int comma)
{
    fprintf(f, "\"%s\":", k);
    chronos_json_escape(f, v);
    if (comma) fputc(',', f);
}

int chronos_emit_jsonl(FILE *f, const chronos_config_t *cfg, const chronos_run_t *run)
{
    struct utsname u;
    memset(&u, 0, sizeof u);
    uname(&u);

    char created[32] = "";
    time_t now = time(NULL);
    struct tm tmv;
    if (gmtime_r(&now, &tmv) != NULL) {
        strftime(created, sizeof created, "%Y-%m-%dT%H:%M:%SZ", &tmv);
    }
    char run_id[64];
    if (cfg->run_id && cfg->run_id[0]) {
        snprintf(run_id, sizeof run_id, "%s", cfg->run_id);
    } else {
        snprintf(run_id, sizeof run_id, "run-%lld-%ld", (long long)now, (long)getpid());
    }

    /* header */
    fputs("{\"type\":\"header\",", f);
    fprintf(f, "\"schema_version\":%d,", CHRONOS_SCHEMA_VERSION);
    kv_str(f, "agent_version", CHRONOS_AGENT_VERSION, 1);
    kv_str(f, "run_id", run_id, 1);
    kv_str(f, "label", cfg->label, 1);
    kv_str(f, "created_utc", created, 1);
    fputs("\"build\":{", f);
    kv_str(f, "commit", CHRONOS_BUILD_COMMIT, 1);
#if defined(__VERSION__)
    kv_str(f, "compiler", __VERSION__, 1);
#else
    kv_str(f, "compiler", "unknown", 1);
#endif
#if defined(__QNX__)
    kv_str(f, "target", "qnx", 0);
#else
    kv_str(f, "target", "posix-sim", 0);
#endif
    fputs("},", f);
    fputs("\"platform\":{", f);
    kv_str(f, "os", chronos_platform_os(), 1);
    kv_str(f, "release", u.release, 1);
    kv_str(f, "version", u.version, 1);
    kv_str(f, "machine", u.machine, 1);
    kv_str(f, "hostname", u.nodename, 1);
    fprintf(f, "\"cpu_count\":%d,", chronos_cpu_count());
    fprintf(f, "\"cycles_per_sec\":%" PRIu64 ",", run->cycles_per_sec);
    kv_str(f, "environment", cfg->environment, 0);
    fputs("},\"config\":{", f);
    kv_str(f, "engine", chronos_engine_name(cfg->engine), 1);
    kv_str(f, "workload", chronos_workload_name(cfg->workload), 1);
    fprintf(f, "\"workload_param\":%" PRIu64 ",", cfg->workload_param);
    fprintf(f, "\"period_ns\":%" PRIu64 ",", cfg->period_ns);
    fprintf(f, "\"deadline_ns\":%" PRIu64 ",", cfg->deadline_ns);
    fprintf(f, "\"iterations\":%u,", cfg->iterations);
    fprintf(f, "\"warmup\":%u,", cfg->warmup);
    fprintf(f, "\"priority\":%d,", cfg->priority);
    fprintf(f, "\"priority_applied\":%s", run->priority_applied ? "true" : "false");
    fputs("}}\n", f);

    /* samples (warmup discarded) */
    uint32_t misses = 0, emitted = 0;
    uint64_t skipped_total = 0;
    uint32_t start = run->count > cfg->warmup ? cfg->warmup : run->count;
    for (uint32_t i = start; i < run->count; i++) {
        const chronos_sample_t *s = &run->samples[i];
        uint64_t exec_ns = chronos_cycles_to_ns(s->exec_cycles, run->cycles_per_sec);
        int64_t latency = (int64_t)(s->wake_ns - s->release_ns);
        int64_t response = (int64_t)(s->end_ns - s->release_ns);
        int miss = response > (int64_t)cfg->deadline_ns;
        misses += (uint32_t)miss;
        skipped_total += s->skipped;
        fprintf(f,
            "{\"type\":\"sample\",\"seq\":%u,\"release_ns\":%" PRIu64 ",\"wake_ns\":%" PRIu64
            ",\"end_ns\":%" PRIu64 ",\"latency_ns\":%" PRId64 ",\"exec_ns\":%" PRIu64
            ",\"response_ns\":%" PRId64 ",\"miss\":%d,\"skipped\":%u}\n",
            emitted, s->release_ns, s->wake_ns, s->end_ns, latency, exec_ns, response, miss, s->skipped);
        emitted++;
    }

    /* footer */
    uint64_t duration = run->count ? run->samples[run->count - 1].end_ns : 0;
    fprintf(f,
        "{\"type\":\"footer\",\"samples\":%u,\"misses\":%u,\"skipped_releases\":%" PRIu64
        ",\"warmup_discarded\":%u,\"duration_ns\":%" PRIu64 ",\"status\":\"%s\"",
        emitted, misses, skipped_total, start, duration, run->error ? "error" : "ok");
    if (run->error) {
        fputc(',', f);
        kv_str(f, "error", run->error_msg, 0);
    }
    fputs("}\n", f);
    return ferror(f) ? -1 : 0;
}
