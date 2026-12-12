# ChronosRT agent build.
#
# QNX cross-build (after sourcing qnxsdp-env.sh / calling qnxsdp-env.bat):
#   make                      -> build/x86_64/chronos-agent, build/x86_64/test_core
#   make ARCH=aarch64le       -> build/aarch64le/...
# POSIX simulation build (non-QNX host, results must be labelled posix-sim):
#   make sim CC=gcc
#
# Cross-compiling proves only that the code builds for QNX. It is NOT evidence
# that the binary runs correctly on QNX; that requires executing it on a target.

ARCH ?= x86_64
QCC ?= qcc
CC_SIM ?= cc

SRCS := src/timeconv.c src/platform.c src/config.c src/workload.c src/engine.c src/emit.c
TEST_SRCS := tests/test_core.c src/timeconv.c src/platform.c src/config.c src/emit.c
# Build provenance: the commit is embedded in every telemetry header ("-dirty" if
# the working tree had uncommitted changes when the binary was built).
GIT_COMMIT := $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)
GIT_DIRTY := $(shell git diff --quiet HEAD -- . 2>/dev/null || echo -dirty)
CFLAGS_COMMON := -std=c11 -O2 -Wall -Wextra -Iinclude -DCHRONOS_BUILD_COMMIT=\"$(GIT_COMMIT)$(GIT_DIRTY)\"
# _QNX_SOURCE exposes QNX extensions (SIGEV_PULSE_INIT, etc.) under -std=c11.
CFLAGS_QNX := $(CFLAGS_COMMON) -D_QNX_SOURCE

OUT := build/$(ARCH)
SIM := build/sim

.PHONY: all qnx sim clean

all: qnx

qnx: $(OUT)/chronos-agent $(OUT)/test_core

$(OUT)/chronos-agent: $(SRCS) src/main.c include/chronos.h
	@mkdir -p $(OUT)
	$(QCC) -Vgcc_nto$(ARCH) $(CFLAGS_QNX) -o $@ $(SRCS) src/main.c

$(OUT)/test_core: $(TEST_SRCS) include/chronos.h
	@mkdir -p $(OUT)
	$(QCC) -Vgcc_nto$(ARCH) $(CFLAGS_QNX) -o $@ $(TEST_SRCS)

sim: $(SIM)/chronos-agent $(SIM)/test_core

$(SIM)/chronos-agent: $(SRCS) src/main.c include/chronos.h
	@mkdir -p $(SIM)
	$(CC_SIM) $(CFLAGS_COMMON) -D_GNU_SOURCE -o $@ $(SRCS) src/main.c -lpthread

$(SIM)/test_core: $(TEST_SRCS) include/chronos.h
	@mkdir -p $(SIM)
	$(CC_SIM) $(CFLAGS_COMMON) -D_GNU_SOURCE -o $@ $(TEST_SRCS) -lpthread

clean:
	rm -rf build
