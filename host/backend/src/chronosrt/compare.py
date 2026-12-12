"""Baseline vs candidate comparison and regression verdicts.

A metric is flagged REGRESSION when, for its tail percentile (default p99) OR
its median (p50), BOTH hold:
  * the percentile grew by more than `threshold_pct`, and
  * the 95% bootstrap confidence interval of (candidate - baseline) for that
    percentile lies entirely above zero.
IMPROVEMENT requires an improvement with no regression at either percentile.

The deadline-miss rate is gated the same way: it regresses only when it grew by
more than `miss_rate_tolerance` (absolute) AND its 95% CI excludes zero.

Why a *block* bootstrap: real-time samples are autocorrelated. Timer stalls and
preemption hit several consecutive activations, so deadline misses come in
bursts. Resampling individual samples (iid bootstrap) treats a 40-activation
stall as 40 independent events and produces confidence intervals that are far
too narrow; on genuine QNX A/A runs (same binary, same configuration) it
reported a significant miss-rate change. The circular block bootstrap resamples
contiguous blocks of ceil(sqrt(n)) activations, which preserves those bursts.
Each bootstrap iteration resamples the same block positions for every metric and
for the miss indicator, so all intervals come from one coherent resample.

A/A noise floor: within-run resampling cannot see between-run variation (a VM,
thermal state or background load can shift a whole run). On genuine QNX VM A/A
runs the miss rate differed by 2.8 percentage points with identical binary and
configuration. Given a repeat of the baseline (`calibrate_noise`), every
threshold is raised to NOISE_FACTOR x the change observed between the two
identical runs, so the gate only reports changes larger than the measured
run-to-run noise.
"""

from __future__ import annotations

import math
import random
from dataclasses import asdict, dataclass, field
from operator import itemgetter
from typing import Any, Sequence

from .ingest import Run
from .stats import percentile_sorted, summarize

MIN_SAMPLES = 30
NOISE_FACTOR = 2.0
COMPARABLE_CONFIG_KEYS = ("engine", "workload", "workload_param", "period_ns", "deadline_ns", "priority")


@dataclass
class CompareOptions:
    metrics: tuple[str, ...] = ("response_ns", "exec_ns", "latency_ns")
    percentile: float = 99.0
    threshold_pct: float = 10.0
    miss_rate_tolerance: float = 0.0
    bootstrap_iterations: int = 300
    block_length: int = 0  # 0 = automatic: ceil(sqrt(n)); 1 = classic iid bootstrap
    seed: int = 1234
    # A/A calibration (see calibrate_noise): "<metric>@p<pct>" -> |delta %| between identical runs
    noise_floor_pct: dict[str, float] = field(default_factory=dict)
    noise_floor_miss: float = 0.0  # |delta miss rate| between identical runs (absolute fraction)
    noise_source: str = ""


@dataclass
class MetricResult:
    metric: str
    percentile: float
    baseline: float
    candidate: float
    delta: float
    delta_pct: float | None
    ci_low: float
    ci_high: float
    baseline_p50: float
    candidate_p50: float
    verdict: str  # REGRESSION | IMPROVEMENT | NO_CHANGE (combined tail + median)
    p50_delta_pct: float | None = None
    p50_ci_low: float = 0.0
    p50_ci_high: float = 0.0
    tail_verdict: str = "NO_CHANGE"
    p50_verdict: str = "NO_CHANGE"
    tail_threshold_pct: float = 0.0
    p50_threshold_pct: float = 0.0


@dataclass
class CompareResult:
    baseline_run_id: str
    candidate_run_id: str
    verdict: str  # REGRESSION | IMPROVEMENT | NO_CHANGE | INCONCLUSIVE
    reasons: list[str]
    metrics: list[MetricResult]
    baseline_miss_rate: float
    candidate_miss_rate: float
    miss_verdict: str
    warnings: list[str] = field(default_factory=list)
    options: dict[str, Any] = field(default_factory=dict)
    miss_ci_low: float = 0.0
    miss_ci_high: float = 0.0
    block_length: dict[str, int] = field(default_factory=dict)
    miss_tolerance: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def auto_block_length(n: int, requested: int = 0) -> int:
    if requested > 0:
        return max(1, min(requested, n))
    return max(1, min(n, math.ceil(math.sqrt(n))))


def block_indices(n: int, block: int, rng: random.Random) -> list[int]:
    """Indices of one circular-block-bootstrap resample of length n."""
    if block <= 1:
        return [rng.randrange(n) for _ in range(n)]
    idx: list[int] = []
    while len(idx) < n:
        start = rng.randrange(n)
        idx.extend((start + j) % n for j in range(block))
    return idx[:n]


def _effective_miss_rate(run: Run) -> float:
    """Misses plus releases that never ran (coalesced pulses), over all releases due."""
    due = len(run.samples) + sum(s.skipped for s in run.samples)
    bad = sum(s.miss for s in run.samples) + sum(s.skipped for s in run.samples)
    return bad / due if due else 0.0


def _comparability_warnings(base: Run, cand: Run) -> list[str]:
    w = []
    for k in COMPARABLE_CONFIG_KEYS:
        if base.config.get(k) != cand.config.get(k):
            w.append(f"config '{k}' differs: baseline={base.config.get(k)!r} candidate={cand.config.get(k)!r}")
    if base.environment != cand.environment:
        w.append(f"environment differs: {base.environment} vs {cand.environment}")
    for k in ("os", "release", "machine", "cycles_per_sec"):
        if base.platform.get(k) != cand.platform.get(k):
            w.append(f"platform '{k}' differs: {base.platform.get(k)!r} vs {cand.platform.get(k)!r}")
    for r, name in ((base, "baseline"), (cand, "candidate")):
        if not r.is_qnx:
            w.append(f"{name} is not QNX target data (environment={r.environment})")
        if r.environment == "vm":
            w.append(f"{name} was measured in a VM: use for relative comparison only, not real-time guarantees")
        if r.footer.get("status") != "ok":
            w.append(f"{name} agent status={r.footer.get('status')}")
    return w


def _ci(diffs: list[float]) -> tuple[float, float]:
    diffs.sort()
    return percentile_sorted(diffs, 2.5), percentile_sorted(diffs, 97.5)


def _bootstrap(base: Run, cand: Run, opts: CompareOptions, pcts: Sequence[float]) -> tuple[dict, tuple, dict]:
    """One shared block bootstrap. Returns ({metric: {p: (lo, hi)}}, miss (lo, hi), block lengths)."""
    rng = random.Random(opts.seed)
    nb, nc = len(base.samples), len(cand.samples)
    lb, lc = auto_block_length(nb, opts.block_length), auto_block_length(nc, opts.block_length)
    series_b = {m: [getattr(s, m) for s in base.samples] for m in opts.metrics}
    series_c = {m: [getattr(s, m) for s in cand.samples] for m in opts.metrics}
    bad_b = [s.miss + s.skipped for s in base.samples]
    due_b = [1 + s.skipped for s in base.samples]
    bad_c = [s.miss + s.skipped for s in cand.samples]
    due_c = [1 + s.skipped for s in cand.samples]
    diffs: dict[str, dict[float, list[float]]] = {m: {p: [] for p in pcts} for m in opts.metrics}
    miss_diffs: list[float] = []
    for _ in range(opts.bootstrap_iterations):
        ib = itemgetter(*block_indices(nb, lb, rng))
        ic = itemgetter(*block_indices(nc, lc, rng))
        for m in opts.metrics:
            rb = sorted(ib(series_b[m]))
            rc = sorted(ic(series_c[m]))
            for p in pcts:
                diffs[m][p].append(percentile_sorted(rc, p) - percentile_sorted(rb, p))
        miss_diffs.append(sum(ic(bad_c)) / sum(ic(due_c)) - sum(ib(bad_b)) / sum(ib(due_b)))
    cis = {m: {p: _ci(diffs[m][p]) for p in pcts} for m in opts.metrics}
    return cis, _ci(miss_diffs), {"baseline": lb, "candidate": lc}


def _key(metric: str, p: float) -> str:
    return f"{metric}@p{p:g}"


def calibrate_noise(base: Run, repeat: Run, opts: CompareOptions | None = None) -> CompareOptions:
    """Return options whose thresholds include the run-to-run noise of an A/A pair."""
    opts = opts or CompareOptions()
    pcts = [opts.percentile] + ([50.0] if opts.percentile != 50.0 else [])
    floors: dict[str, float] = {}
    for m in opts.metrics:
        bv = sorted(getattr(s, m) for s in base.samples)
        rv = sorted(getattr(s, m) for s in repeat.samples)
        for p in pcts:
            bp, rp = percentile_sorted(bv, p), percentile_sorted(rv, p)
            floors[_key(m, p)] = abs(rp - bp) / bp * 100.0 if bp > 0 else 0.0
    out = CompareOptions(**{**asdict(opts), "noise_floor_pct": floors,
                            "noise_floor_miss": abs(_effective_miss_rate(repeat) - _effective_miss_rate(base)),
                            "noise_source": f"{base.run_id} vs {repeat.run_id}"})
    out.metrics = tuple(out.metrics)
    return out


def effective_threshold_pct(opts: CompareOptions, metric: str, p: float) -> float:
    return max(opts.threshold_pct, NOISE_FACTOR * opts.noise_floor_pct.get(_key(metric, p), 0.0))


def effective_miss_tolerance(opts: CompareOptions) -> float:
    return max(opts.miss_rate_tolerance, NOISE_FACTOR * opts.noise_floor_miss)


def _verdict(metric: str, bv: Sequence[float], cv: Sequence[float], p: float, ci: tuple[float, float],
             opts: CompareOptions) -> dict[str, Any]:
    bp = percentile_sorted(bv, p)
    cp = percentile_sorted(cv, p)
    delta = cp - bp
    delta_pct = (delta / bp * 100.0) if bp > 0 else None
    lo, hi = ci
    thr = effective_threshold_pct(opts, metric, p)
    big = delta_pct is not None and abs(delta_pct) > thr
    if bp <= 0 and cp > 0:
        big = True  # from zero to non-zero is always a meaningful change
    reason = ""
    if big and delta > 0 and lo > 0:
        verdict = "REGRESSION"
        pct = f"{delta_pct:+.1f}%" if delta_pct is not None else "from 0"
        reason = (f"{metric} p{p:g} {bp:.0f} -> {cp:.0f} ns ({pct} > {thr:.1f}% threshold, "
                  f"95% CI [{lo:.0f}, {hi:.0f}])")
    elif big and delta < 0 and hi < 0:
        verdict = "IMPROVEMENT"
    else:
        verdict = "NO_CHANGE"
    return {"base": bp, "cand": cp, "delta": delta, "delta_pct": delta_pct, "lo": lo, "hi": hi,
            "verdict": verdict, "reason": reason, "threshold_pct": thr}


def compare_runs(base: Run, cand: Run, opts: CompareOptions | None = None) -> CompareResult:
    opts = opts or CompareOptions()
    warnings = _comparability_warnings(base, cand)
    reasons: list[str] = []
    results: list[MetricResult] = []

    nb, nc = len(base.samples), len(cand.samples)
    b_rate = _effective_miss_rate(base)
    c_rate = _effective_miss_rate(cand)

    if nb < MIN_SAMPLES or nc < MIN_SAMPLES:
        return CompareResult(
            baseline_run_id=base.run_id, candidate_run_id=cand.run_id, verdict="INCONCLUSIVE",
            reasons=[f"need at least {MIN_SAMPLES} samples per run (baseline={nb}, candidate={nc})"],
            metrics=[], baseline_miss_rate=b_rate, candidate_miss_rate=c_rate, miss_verdict="INCONCLUSIVE",
            warnings=warnings, options=asdict(opts),
        )

    # The tail percentile is the primary gate, but the median is checked too: a
    # heavier workload can shift the whole distribution up while a noisy baseline
    # tail (VM stalls) makes the tail alone look like an improvement.
    pcts = [opts.percentile] + ([50.0] if opts.percentile != 50.0 else [])
    cis, miss_ci, blocks = _bootstrap(base, cand, opts, pcts)

    for metric in opts.metrics:
        bv = sorted(getattr(s, metric) for s in base.samples)
        cv = sorted(getattr(s, metric) for s in cand.samples)
        checks = [_verdict(metric, bv, cv, p, cis[metric][p], opts) for p in pcts]
        tail = checks[0]
        med = checks[1] if len(checks) > 1 else checks[0]
        kinds = [c["verdict"] for c in checks]
        if "REGRESSION" in kinds:
            verdict = "REGRESSION"
            reasons.extend(c["reason"] for c in checks if c["verdict"] == "REGRESSION")
            if "IMPROVEMENT" in kinds:
                warnings.append(f"{metric}: median and tail moved in opposite directions; reported as REGRESSION")
        elif "IMPROVEMENT" in kinds:
            verdict = "IMPROVEMENT"
        else:
            verdict = "NO_CHANGE"
        results.append(MetricResult(
            metric=metric, percentile=opts.percentile, baseline=tail["base"], candidate=tail["cand"],
            delta=tail["delta"], delta_pct=tail["delta_pct"], ci_low=tail["lo"], ci_high=tail["hi"],
            baseline_p50=percentile_sorted(bv, 50), candidate_p50=percentile_sorted(cv, 50), verdict=verdict,
            p50_delta_pct=med["delta_pct"], p50_ci_low=med["lo"], p50_ci_high=med["hi"],
            tail_verdict=tail["verdict"], p50_verdict=med["verdict"],
            tail_threshold_pct=tail["threshold_pct"], p50_threshold_pct=med["threshold_pct"],
        ))

    mlo, mhi = miss_ci
    tol = effective_miss_tolerance(opts)
    if c_rate > b_rate + tol and mlo > 0:
        miss_verdict = "REGRESSION"
        reasons.append(f"effective deadline miss rate {b_rate:.4%} -> {c_rate:.4%} "
                       f"(95% CI of change [{mlo:+.4%}, {mhi:+.4%}], tolerance {tol:.4%})")
    elif c_rate < b_rate - tol and mhi < 0:
        miss_verdict = "IMPROVEMENT"
    else:
        miss_verdict = "NO_CHANGE"

    verdicts = [r.verdict for r in results] + [miss_verdict]
    if "REGRESSION" in verdicts:
        overall = "REGRESSION"
    elif "IMPROVEMENT" in verdicts:
        overall = "IMPROVEMENT"
    else:
        overall = "NO_CHANGE"

    return CompareResult(
        baseline_run_id=base.run_id, candidate_run_id=cand.run_id, verdict=overall, reasons=reasons,
        metrics=results, baseline_miss_rate=b_rate, candidate_miss_rate=c_rate, miss_verdict=miss_verdict,
        warnings=warnings, options=asdict(opts), miss_ci_low=mlo, miss_ci_high=mhi, block_length=blocks,
        miss_tolerance=tol,
    )


def compare_summaries(base: Run, cand: Run) -> dict[str, Any]:
    return {"baseline": summarize(base), "candidate": summarize(cand)}
