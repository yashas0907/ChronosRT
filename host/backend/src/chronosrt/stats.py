"""Descriptive statistics for timing samples.

Percentiles use linear interpolation between closest ranks (the same as
NumPy's default "linear" method), implemented in pure Python so the host tools
need no numeric dependencies.
"""

from __future__ import annotations

import math
from typing import Any, Iterable, Sequence

from .ingest import Run

PERCENTILES = (50.0, 90.0, 95.0, 99.0, 99.9)
METRICS = ("latency_ns", "exec_ns", "response_ns")


def percentile_sorted(values: Sequence[float], p: float) -> float:
    """p in [0, 100]; values must be sorted ascending and non-empty."""
    if not values:
        raise ValueError("percentile of empty sequence")
    if not 0.0 <= p <= 100.0:
        raise ValueError("p must be within [0, 100]")
    if len(values) == 1:
        return float(values[0])
    pos = (len(values) - 1) * (p / 100.0)
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return float(values[lo])
    frac = pos - lo
    return values[lo] + (values[hi] - values[lo]) * frac


def describe(values: Iterable[float]) -> dict[str, float | int | None]:
    data = sorted(values)
    n = len(data)
    if n == 0:
        return {"count": 0, "min": None, "max": None, "mean": None, "stdev": None,
                **{_pkey(p): None for p in PERCENTILES}}
    mean = sum(data) / n
    var = sum((x - mean) ** 2 for x in data) / (n - 1) if n > 1 else 0.0
    out: dict[str, float | int | None] = {
        "count": n,
        "min": data[0],
        "max": data[-1],
        "mean": mean,
        "stdev": math.sqrt(var),
    }
    for p in PERCENTILES:
        out[_pkey(p)] = percentile_sorted(data, p)
    return out


def _pkey(p: float) -> str:
    return "p" + (str(int(p)) if float(p).is_integer() else str(p).replace(".", "_"))


def period_jitter(release_wakes: Sequence[int]) -> dict[str, float | None]:
    """Jitter of the actual inter-activation interval (wake[k] - wake[k-1])."""
    if len(release_wakes) < 2:
        return {"min_interval_ns": None, "max_interval_ns": None, "jitter_ns": None, "interval_stdev_ns": None}
    diffs = [b - a for a, b in zip(release_wakes, release_wakes[1:])]
    d = describe(diffs)
    return {
        "min_interval_ns": d["min"],
        "max_interval_ns": d["max"],
        "jitter_ns": (d["max"] - d["min"]) if d["max"] is not None else None,  # type: ignore[operator]
        "interval_stdev_ns": d["stdev"],
    }


def summarize(run: Run) -> dict[str, Any]:
    s = run.samples
    n = len(s)
    misses = sum(x.miss for x in s)
    skipped = sum(x.skipped for x in s)
    worst_streak = streak = 0
    for x in s:
        streak = streak + 1 if x.miss else 0
        worst_streak = max(worst_streak, streak)
    cfg = run.config
    summary: dict[str, Any] = {
        "run_id": run.run_id,
        "label": run.label,
        "environment": run.environment,
        "os": run.platform.get("os"),
        "is_qnx": run.is_qnx,
        "engine": cfg["engine"],
        "workload": cfg["workload"],
        "period_ns": cfg["period_ns"],
        "deadline_ns": cfg["deadline_ns"],
        "samples": n,
        "misses": misses,
        "miss_rate": (misses / n) if n else 0.0,
        "skipped_releases": skipped,
        "releases_due": n + skipped,
        # A release that never got its own activation missed its deadline too.
        "effective_miss_rate": ((misses + skipped) / (n + skipped)) if (n + skipped) else 0.0,
        "max_consecutive_misses": worst_streak,
        "status": run.footer.get("status"),
        "warnings": list(run.warnings),
    }
    for m in METRICS:
        summary[m] = describe(getattr(x, m) for x in s)
    summary["period"] = period_jitter([x.wake_ns for x in s])
    return summary
