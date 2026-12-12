/*
 * Deterministic synthetic workloads. All buffers are allocated in init(),
 * never inside the measured loop.
 */
#define _POSIX_C_SOURCE 200809L
#include "chronos.h"

#include <errno.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

#if defined(__QNX__)
#include <sys/neutrino.h>
#endif

static volatile uint64_t g_sink;
static unsigned char *g_mem;
static size_t g_mem_len;

static void run_cpu(uint64_t loops)
{
    uint64_t x = 0x9E3779B97F4A7C15ull;
    for (uint64_t i = 0; i < loops; i++) {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
    }
    g_sink = x;
}

static void run_mem(void)
{
    uint64_t acc = 0;
    for (size_t i = 0; i < g_mem_len; i += 64) {
        g_mem[i] = (unsigned char)(g_mem[i] + 1u);
        acc += g_mem[i];
    }
    g_sink = acc;
}

#if defined(__QNX__)
/* ---- IPC workload: synchronous MsgSend/MsgReceive/MsgReply round trips ---- */
typedef struct { uint32_t type; uint32_t value; } ipc_msg_t;

static int g_ipc_chid = -1;
static int g_ipc_coid = -1;
static pthread_t g_ipc_thread;
static int g_ipc_thread_started;

static void *ipc_server(void *arg)
{
    (void)arg;
    for (;;) {
        union { ipc_msg_t msg; struct _pulse pulse; } buf;
        rcvid_t rcvid = MsgReceive(g_ipc_chid, &buf, sizeof buf, NULL);
        if (rcvid == -1) {
            break;
        }
        if (rcvid == 0) { /* pulse: shutdown request */
            break;
        }
        ipc_msg_t reply = { buf.msg.type, buf.msg.value + 1u };
        MsgReply(rcvid, 0, &reply, sizeof reply);
    }
    return NULL;
}

static void run_ipc(uint64_t round_trips)
{
    ipc_msg_t out = { 1u, 0u }, in = { 0u, 0u };
    for (uint64_t i = 0; i < round_trips; i++) {
        out.value = (uint32_t)i;
        if (MsgSend(g_ipc_coid, &out, sizeof out, &in, sizeof in) == -1) {
            break;
        }
    }
    g_sink = in.value;
}
#endif

int chronos_workload_init(const chronos_config_t *cfg, char *msg, size_t msglen)
{
    switch (cfg->workload) {
    case WL_NONE:
    case WL_CPU:
        return 0;
    case WL_MEM:
        g_mem_len = (size_t)cfg->workload_param * 1024u;
        if (g_mem_len == 0) {
            snprintf(msg, msglen, "mem workload needs --param=<KiB> > 0");
            return EINVAL;
        }
        g_mem = calloc(1, g_mem_len);
        if (g_mem == NULL) {
            snprintf(msg, msglen, "cannot allocate %zu bytes", g_mem_len);
            return ENOMEM;
        }
        return 0;
    case WL_IPC:
#if defined(__QNX__)
        g_ipc_chid = ChannelCreate(_NTO_CHF_PRIVATE);
        if (g_ipc_chid == -1) {
            snprintf(msg, msglen, "ChannelCreate failed: %s", strerror(errno));
            return errno;
        }
        g_ipc_coid = ConnectAttach(0, 0, g_ipc_chid, _NTO_SIDE_CHANNEL, 0);
        if (g_ipc_coid == -1) {
            snprintf(msg, msglen, "ConnectAttach failed: %s", strerror(errno));
            return errno;
        }
        if (pthread_create(&g_ipc_thread, NULL, ipc_server, NULL) != 0) {
            snprintf(msg, msglen, "pthread_create failed");
            return EAGAIN;
        }
        g_ipc_thread_started = 1;
        return 0;
#else
        snprintf(msg, msglen, "ipc workload requires QNX native message passing");
        return ENOTSUP;
#endif
    }
    snprintf(msg, msglen, "unknown workload");
    return EINVAL;
}

void chronos_workload_run(const chronos_config_t *cfg)
{
    switch (cfg->workload) {
    case WL_NONE: break;
    case WL_CPU: run_cpu(cfg->workload_param); break;
    case WL_MEM: run_mem(); break;
    case WL_IPC:
#if defined(__QNX__)
        run_ipc(cfg->workload_param);
#endif
        break;
    }
}

void chronos_workload_fini(void)
{
    free(g_mem);
    g_mem = NULL;
    g_mem_len = 0;
#if defined(__QNX__)
    if (g_ipc_thread_started) {
        MsgSendPulse(g_ipc_coid, -1, 1, 0);
        pthread_join(g_ipc_thread, NULL);
        g_ipc_thread_started = 0;
    }
    if (g_ipc_coid != -1) { ConnectDetach(g_ipc_coid); g_ipc_coid = -1; }
    if (g_ipc_chid != -1) { ChannelDestroy(g_ipc_chid); g_ipc_chid = -1; }
#endif
}
