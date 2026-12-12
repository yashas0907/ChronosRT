#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv)
{
    chronos_config_t cfg;
    int prc = chronos_parse_args(argc, argv, &cfg, stderr);
    if (prc != 0) {
        return prc > 0 ? 0 : 2;
    }
    char msg[160];
    if (chronos_validate_config(&cfg, msg, sizeof msg) != 0) {
        fprintf(stderr, "chronos-agent: %s\n", msg);
        return 2;
    }

    chronos_run_t run;
    memset(&run, 0, sizeof run);
    run.capacity = cfg.iterations + cfg.warmup;
    /* Allocate and pre-fault the whole sample buffer before measuring. */
    run.samples = calloc(run.capacity, sizeof *run.samples);
    if (run.samples == NULL) {
        fprintf(stderr, "chronos-agent: cannot allocate %u samples\n", run.capacity);
        return 1;
    }
    memset(run.samples, 0, (size_t)run.capacity * sizeof *run.samples);

    if (chronos_workload_init(&cfg, msg, sizeof msg) != 0) {
        fprintf(stderr, "chronos-agent: workload init failed: %s\n", msg);
        free(run.samples);
        return 1;
    }

    if (cfg.priority > 0) {
        int rc = chronos_set_fifo_priority(cfg.priority);
        run.priority_applied = (rc == 0);
        if (rc != 0) {
            fprintf(stderr, "chronos-agent: warning: SCHED_FIFO priority %d not applied: %s\n",
                    cfg.priority, strerror(rc));
        }
    }

    int erc = chronos_run_engine(&cfg, &run);
    chronos_workload_fini();
    if (erc != 0) {
        fprintf(stderr, "chronos-agent: engine error: %s\n", run.error_msg);
    }

    FILE *out = stdout;
    if (cfg.out_path && strcmp(cfg.out_path, "-") != 0) {
        out = fopen(cfg.out_path, "w");
        if (out == NULL) {
            fprintf(stderr, "chronos-agent: cannot open %s: %s\n", cfg.out_path, strerror(errno));
            free(run.samples);
            return 1;
        }
    }
    int wrc = chronos_emit_jsonl(out, &cfg, &run);
    if (out != stdout) {
        fclose(out);
    }
    free(run.samples);
    if (wrc != 0) {
        fprintf(stderr, "chronos-agent: write error\n");
        return 1;
    }
    return erc != 0 ? 1 : 0;
}
