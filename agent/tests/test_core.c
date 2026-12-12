/* Unit tests for portable agent logic (time conversion, arg parsing, JSON). */
#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <stdlib.h>
#include <string.h>

static int failures;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static void test_cycles_to_ns(void)
{
    CHECK(chronos_cycles_to_ns(0, 1000000000ull) == 0);
    CHECK(chronos_cycles_to_ns(123, 0) == 0);                     /* unknown frequency */
    CHECK(chronos_cycles_to_ns(1000000000ull, 1000000000ull) == 1000000000ull);
    CHECK(chronos_cycles_to_ns(2400, 2400000000ull) == 1000);     /* 2.4 GHz: 2400 cycles = 1 us */
    CHECK(chronos_cycles_to_ns(54, 54000000ull) == 1000);         /* 54 MHz (RPi4 generic timer) */
    CHECK(chronos_cycles_to_ns(1, 3000000000ull) == 0);           /* truncation below 1 ns */
    /* large values: ~1 hour at 3.7 GHz must not overflow */
    uint64_t cps = 3700000000ull;
    uint64_t cyc = cps * 3600ull + cps / 2;
    CHECK(chronos_cycles_to_ns(cyc, cps) == 3600500000000ull);
}

static void test_parse_defaults(void)
{
    chronos_config_t c;
    char *argv[] = { "agent", NULL };
    CHECK(chronos_parse_args(1, argv, &c, stderr) == 0);
    CHECK(c.period_ns == 1000000ull);
    CHECK(c.deadline_ns == c.period_ns);
    CHECK(c.iterations == 1000);
    CHECK(c.warmup == 50);
    CHECK(strcmp(c.environment, "unknown") == 0);
}

static void test_parse_values(void)
{
    chronos_config_t c;
    char *argv[] = { "agent", "--engine=nanosleep", "--workload=mem", "--param=64",
                     "--period-us=500", "--deadline-us=200", "--iterations=10", "--warmup=0",
                     "--priority=20", "--label=x", "--environment=posix-sim", NULL };
    CHECK(chronos_parse_args(11, argv, &c, stderr) == 0);
    CHECK(c.engine == ENGINE_NANOSLEEP);
    CHECK(c.workload == WL_MEM);
    CHECK(c.workload_param == 64);
    CHECK(c.period_ns == 500000ull);
    CHECK(c.deadline_ns == 200000ull);
    CHECK(c.iterations == 10 && c.warmup == 0 && c.priority == 20);
}

static void test_parse_errors(void)
{
    chronos_config_t c;
    FILE *devnull = tmpfile();
    char *a1[] = { "agent", "--period-us=-5", NULL };
    char *a2[] = { "agent", "--bogus=1", NULL };
    char *a3[] = { "agent", "positional", NULL };
    char *a4[] = { "agent", "--priority=999", NULL };
    CHECK(chronos_parse_args(2, a1, &c, devnull) == -1);
    CHECK(chronos_parse_args(2, a2, &c, devnull) == -1);
    CHECK(chronos_parse_args(2, a3, &c, devnull) == -1);
    CHECK(chronos_parse_args(2, a4, &c, devnull) == -1);
    if (devnull) fclose(devnull);
}

static void test_json_escape(void)
{
    FILE *f = tmpfile();
    char buf[64] = { 0 };
    if (!f) { failures++; return; }
    chronos_json_escape(f, "a\"b\\c\n\x01");
    rewind(f);
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    buf[n] = '\0';
    fclose(f);
    CHECK(strcmp(buf, "\"a\\\"b\\\\c\\n\\u0001\"") == 0);
}

int main(void)
{
    test_cycles_to_ns();
    test_parse_defaults();
    test_parse_values();
    test_parse_errors();
    test_json_escape();
    if (failures) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("test_core: all checks passed\n");
    return 0;
}
