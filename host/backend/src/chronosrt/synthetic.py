"""Deterministic SYNTHETIC telemetry for tests and clearly-labelled demo scenarios.

Every file produced here is labelled os="SYNTHETIC", environment="synthetic-test"
so it can never be mistaken for QNX measurements.
"""

from __future__ import annotations

import json
import random


def make_run_text(
    run_id: str = "synthetic-1",
    n: int = 500,
    period_ns: int = 1_000_000,
    deadline_ns: int = 1_000_000,
    exec_mean_ns: float = 200_000,
    exec_sd_ns: float = 5_000,
    latency_mean_ns: float = 10_000,
    latency_sd_ns: float = 1_000,
    seed: int = 1,
    force_miss_every: int = 0,
    workload: str = "cpu",
    environment: str = "synthetic-test",
    os_name: str = "SYNTHETIC",
    skip_every: int = 0,
    label: str = "synthetic",
) -> str:
    if os_name == "QNX" or environment in ("hw", "vm"):
        raise ValueError("synthetic data must never be labelled as QNX target data")
    rng = random.Random(seed)
    header = {
        "type": "header", "schema_version": 1, "agent_version": "test", "run_id": run_id, "label": label,
        "created_utc": "2026-12-06T00:00:00Z",
        "platform": {"os": os_name, "release": "0", "version": "0", "machine": "test", "hostname": "test",
                     "cpu_count": 1, "cycles_per_sec": 1_000_000_000, "environment": environment},
        "config": {"engine": "nanosleep", "workload": workload, "workload_param": 1000, "period_ns": period_ns,
                   "deadline_ns": deadline_ns, "iterations": n, "warmup": 0, "priority": 0, "priority_applied": False},
    }
    lines = [json.dumps(header)]
    misses = 0
    skipped_total = 0
    end = 0
    for k in range(n):
        release = 20_000_000 + k * period_ns
        lat = max(0, int(rng.gauss(latency_mean_ns, latency_sd_ns)))
        ex = max(0, int(rng.gauss(exec_mean_ns, exec_sd_ns)))
        if force_miss_every and k % force_miss_every == 0:
            ex = deadline_ns + 1
        wake = release + lat
        end = wake + ex
        resp = end - release
        miss = 1 if resp > deadline_ns else 0
        misses += miss
        rec = {"type": "sample", "seq": k, "release_ns": release, "wake_ns": wake, "end_ns": end,
               "latency_ns": lat, "exec_ns": ex, "response_ns": resp, "miss": miss}
        if skip_every:
            rec["skipped"] = 1 if (k and k % skip_every == 0) else 0
            skipped_total += rec["skipped"]
        lines.append(json.dumps(rec))
    footer = {"type": "footer", "samples": n, "misses": misses, "warmup_discarded": 0, "duration_ns": end, "status": "ok"}
    if skip_every:
        footer["skipped_releases"] = skipped_total
    lines.append(json.dumps(footer))
    return "\n".join(lines) + "\n"
