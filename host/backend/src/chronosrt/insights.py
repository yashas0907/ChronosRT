"""Chronos Intelligence: deterministic, evidence-based analysis of runs.

Runs strictly on the host, after collection; never part of the measurement path.
Every finding is one of:

  fact            - directly measured, with the numbers that prove it
  hypothesis      - a plausible explanation consistent with the evidence;
                    always phrased as such and never presented as a cause
  data-quality    - the evidence itself is weak, inconsistent or incomplete
  recommendation  - a concrete follow-up experiment

Each finding carries `evidence` (the numbers it is based on) so a reader can
check it. Nothing here guesses beyond what the samples and metadata support.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Sequence

from .compare import CompareResult
from .ingest import Run
from .stats import percentile_sorted

FACT, HYPOTHESIS, DATA, RECOMMEND = "fact", "hypothesis", "data-quality", "recommendation"
INFO, WARN, CRITICAL = "info", "warn", "critical"


@dataclass
class Finding:
    id: str
    kind: str
    severity: str
    title: str
    detail: str
    evidence: dict[str, Any] = field(default_factory=dict)


def _fmt(ns: float | None) -> str:
    if ns is None:
        return "n/a"
    a = abs(ns)
    if a >= 1e6:
        return f"{ns / 1e6:.3f} ms"
    if a >= 1e3:
        return f"{ns / 1e3:.2f} µs"
    return f"{ns:.0f} ns"


def _pct(values: Sequence[float], p: float) -> float:
    return percentile_sorted(values, p)


# --------------------------------------------------------------------------- #
# distribution helpers
# --------------------------------------------------------------------------- #

def find_modes(values: Sequence[float]) -> dict[str, Any] | None:
    """Detect two well-separated clusters (1-D 2-means on the central 98%).

    Reported only when the clusters are clearly separated: centers >= 15% apart,
    the smaller cluster holds >= 10% of samples, and the gap between clusters is
    at least 3x the larger within-cluster IQR. Returns None otherwise.
    """
    data = sorted(values)
    n = len(data)
    if n < 100:
        return None
    lo, hi = _pct(data, 1), _pct(data, 99)
    core = [v for v in data if lo <= v <= hi]
    if len(core) < 50 or core[-1] <= core[0]:
        return None
    c1, c2 = _pct(core, 25), _pct(core, 75)
    for _ in range(50):
        mid = (c1 + c2) / 2
        a = [v for v in core if v <= mid]
        b = [v for v in core if v > mid]
        if not a or not b:
            return None
        n1, n2 = sum(a) / len(a), sum(b) / len(b)
        if (n1, n2) == (c1, c2):
            break
        c1, c2 = n1, n2
    a = [v for v in core if v <= (c1 + c2) / 2]
    b = [v for v in core if v > (c1 + c2) / 2]
    wa, wb = len(a) / len(core), len(b) / len(core)
    iqr = max(_pct(a, 75) - _pct(a, 25), _pct(b, 75) - _pct(b, 25))
    gap = b[0] - a[-1]
    sep = (c2 - c1) / c1 if c1 > 0 else 0.0
    if sep < 0.15 or min(wa, wb) < 0.10 or gap < 3 * max(iqr, 1e-9):
        return None
    return {"low_center_ns": _pct(a, 50), "high_center_ns": _pct(b, 50), "low_share": wa, "high_share": wb,
            "separation_pct": sep * 100, "gap_ns": gap}


def miss_bursts(miss: Sequence[int]) -> dict[str, Any]:
    """Runs of consecutive misses, and how clustered they are vs independent misses."""
    runs: list[int] = []
    cur = 0
    for m in miss:
        if m:
            cur += 1
        elif cur:
            runs.append(cur)
            cur = 0
    if cur:
        runs.append(cur)
    n, k = len(miss), sum(miss)
    rate = k / n if n else 0.0
    # Under independent misses with rate r, the expected run length is 1/(1-r).
    expected = 1 / (1 - rate) if rate < 1 else None
    mean_run = (sum(runs) / len(runs)) if runs else 0.0
    return {"bursts": len(runs), "longest": max(runs, default=0), "mean_burst": mean_run,
            "expected_if_independent": expected, "miss_rate": rate}


def stall_episodes(latency: Sequence[int], period_ns: int) -> dict[str, Any]:
    """Episodes where activation latency exceeded several periods (timer/scheduling stalls)."""
    thr = max(5 * period_ns, 5_000_000)  # >= 5 periods and >= 5 ms
    episodes: list[tuple[int, int]] = []  # (start seq, peak latency)
    inside = False
    for i, v in enumerate(latency):
        if v > thr and not inside:
            episodes.append((i, v))
            inside = True
        elif v > thr and inside:
            s, peak = episodes[-1]
            episodes[-1] = (s, max(peak, v))
        elif v <= thr:
            inside = False
    gaps = [b[0] - a[0] for a, b in zip(episodes, episodes[1:])]
    return {"threshold_ns": thr, "episodes": len(episodes),
            "peak_ns": max((p for _, p in episodes), default=0),
            "median_spacing_releases": (sorted(gaps)[len(gaps) // 2] if gaps else None)}


def trend(values: Sequence[float]) -> float:
    """Least-squares slope per sample (ns / activation)."""
    n = len(values)
    if n < 3:
        return 0.0
    mx = (n - 1) / 2
    my = sum(values) / n
    num = sum((i - mx) * (v - my) for i, v in enumerate(values))
    den = sum((i - mx) ** 2 for i in range(n))
    return num / den if den else 0.0


# --------------------------------------------------------------------------- #
# run analysis
# --------------------------------------------------------------------------- #

def analyze_run(run: Run, integrity: dict[str, Any] | None = None) -> list[Finding]:
    f: list[Finding] = []
    s = run.samples
    cfg = run.config
    n = len(s)
    period, deadline = cfg["period_ns"], cfg["deadline_ns"]
    if n == 0:
        return [Finding("no-samples", DATA, CRITICAL, "Run has no samples", "Nothing can be analysed.")]

    exec_v = sorted(x.exec_ns for x in s)
    lat_v = sorted(x.latency_ns for x in s)
    resp_v = sorted(x.response_ns for x in s)
    misses = sum(x.miss for x in s)

    # --- provenance / data quality -------------------------------------------------
    os_name, env = run.platform.get("os"), run.environment
    if not (os_name == "QNX" and env in ("hw", "vm")):
        f.append(Finding("not-qnx", DATA, CRITICAL, "Not QNX target data",
                         f"os={os_name}, environment={env}. Use only for demonstrating the tooling; "
                         "never as evidence about QNX timing.", {"os": os_name, "environment": env}))
    elif env == "vm":
        f.append(Finding("vm", DATA, WARN, "Measured in a virtual machine",
                         "Absolute timings include hypervisor scheduling effects. Valid for relative "
                         "comparisons under identical conditions; not evidence of hardware real-time behaviour.",
                         {"environment": env}))
    if integrity and integrity.get("status") == "failed":
        bad = [c["check"] for c in integrity.get("checks", []) if c["status"] == "fail"]
        f.append(Finding("integrity", DATA, CRITICAL, "Integrity verification failed",
                         f"Failed checks: {', '.join(bad)}.", {"failed": bad}))
    if n < 1000:
        f.append(Finding("few-samples", DATA, WARN, "Small sample for tail statistics",
                         f"{n} samples: p99 rests on ~{max(n // 100, 0)} values and p99.9 on fewer than one. "
                         "Collect >= 1000 samples for p99 and >= 10000 for p99.9.", {"samples": n}))
    if cfg.get("priority", 0) > 0 and not cfg.get("priority_applied", False):
        f.append(Finding("priority", DATA, WARN, "Requested priority not applied",
                         f"SCHED_FIFO {cfg['priority']} was requested but not applied; the task competed at its "
                         "default priority.", {"priority": cfg["priority"]}))
    if cfg.get("warmup", 0) == 0:
        f.append(Finding("no-warmup", DATA, INFO, "No warm-up activations",
                         "Cold caches and first-touch page faults are included in the statistics."))
    if not (run.header.get("build") or {}).get("commit"):
        f.append(Finding("no-build", DATA, INFO, "No embedded build commit",
                         f"Agent {run.header.get('agent_version')} does not record its build commit "
                         "(added in 0.3.1); binary provenance relies on the sidecar file only."))
    for w in run.warnings:
        if "release attribution is unreliable" in w or "pre-0.2.0" in w:
            f.append(Finding("agent-bug", DATA, CRITICAL, "Known measurement defect in this agent version", w))

    # --- core facts ----------------------------------------------------------------
    util = _pct(exec_v, 50) / period
    f.append(Finding("utilization", FACT, WARN if util > 0.7 else INFO, "Workload utilisation",
                     f"Median execution {_fmt(_pct(exec_v, 50))} uses {util:.1%} of the {_fmt(period)} period "
                     f"(p99 {_fmt(_pct(exec_v, 99))} = {_pct(exec_v, 99) / period:.1%}).",
                     {"exec_p50_ns": _pct(exec_v, 50), "exec_p99_ns": _pct(exec_v, 99), "period_ns": period}))
    if misses:
        b = miss_bursts([x.miss for x in s])
        f.append(Finding("misses", FACT, CRITICAL if misses / n > 0.01 else WARN, "Deadline misses",
                         f"{misses} of {n} activations ({misses / n:.2%}) finished after the {_fmt(deadline)} "
                         f"deadline, in {b['bursts']} bursts (longest {b['longest']} consecutive).",
                         {"misses": misses, "samples": n, **b}))
        if b["bursts"] and b["expected_if_independent"] and b["mean_burst"] > 2 * b["expected_if_independent"]:
            f.append(Finding("miss-clustering", FACT, WARN, "Misses are clustered, not random",
                             f"Mean burst length {b['mean_burst']:.1f} vs {b['expected_if_independent']:.1f} expected "
                             "if misses were independent: something delays several consecutive releases at once.",
                             b))
        # what dominates response time on missed activations?
        missed = [x for x in s if x.miss]
        lat_share = sum(x.latency_ns for x in missed) / max(sum(x.response_ns for x in missed), 1)
        if lat_share > 0.6:
            f.append(Finding("miss-cause-latency", FACT, WARN, "Misses are dominated by activation latency",
                             f"On missed activations {lat_share:.0%} of the response time was spent waiting to be "
                             "woken (release → wake), not executing the workload.",
                             {"latency_share_on_misses": lat_share}))
            f.append(Finding("hyp-latency", HYPOTHESIS, INFO, "Likely scheduling / timer delivery delays",
                             "Consistent with timer interrupts or the measuring thread being delayed (higher-priority "
                             "work, hypervisor descheduling in a VM, or interrupt latency). The data alone cannot "
                             "distinguish these.", {}))
        elif lat_share < 0.4:
            f.append(Finding("miss-cause-exec", FACT, WARN, "Misses are dominated by execution time",
                             f"On missed activations {1 - lat_share:.0%} of the response time was workload execution.",
                             {"exec_share_on_misses": 1 - lat_share}))
    else:
        f.append(Finding("no-misses", FACT, INFO, "No deadline misses",
                         f"All {n} activations completed within {_fmt(deadline)} (max response {_fmt(resp_v[-1])}).",
                         {"max_response_ns": resp_v[-1]}))

    st = stall_episodes([x.latency_ns for x in s], period)
    if st["episodes"]:
        spacing = st["median_spacing_releases"]
        f.append(Finding("stalls", FACT, WARN, "Activation stalls detected",
                         f"{st['episodes']} episode(s) where wake-up latency exceeded {_fmt(st['threshold_ns'])}, "
                         f"peaking at {_fmt(st['peak_ns'])}"
                         + (f"; median spacing {spacing} releases (~{_fmt(spacing * period)})." if spacing else "."),
                         st))

    slope = trend([x.latency_ns for x in s])
    drift = slope * n
    if drift > max(period, 1_000_000) and drift > 0.5 * _pct(lat_v, 50):
        f.append(Finding("backlog", FACT, WARN, "Latency grows over the run",
                         f"Linear trend of +{_fmt(drift)} across {n} activations: releases fall further behind.",
                         {"slope_ns_per_activation": slope}))
        f.append(Finding("hyp-backlog", HYPOTHESIS, INFO, "Possible overload or accumulating backlog",
                         "Consistent with demand exceeding capacity (execution + overheads > period) or a "
                         "periodic disturbance growing in frequency.", {}))

    modes = find_modes([x.exec_ns for x in s])
    if modes:
        f.append(Finding("exec-bimodal", FACT, WARN, "Execution time is bimodal",
                         f"Two clusters near {_fmt(modes['low_center_ns'])} ({modes['low_share']:.0%}) and "
                         f"{_fmt(modes['high_center_ns'])} ({modes['high_share']:.0%}), "
                         f"{modes['separation_pct']:.0f}% apart. Percentiles that fall between clusters can "
                         "jump when the mix shifts, even with no code change.", modes))
        f.append(Finding("hyp-bimodal", HYPOTHESIS, INFO, "Two execution regimes",
                         "For a deterministic workload this usually indicates an environmental factor: CPU "
                         "frequency/power states, the core the thread ran on, cache/TLB state or (in a VM) "
                         "virtual CPU placement. Not attributable to a specific cause from this data.", {}))

    tail = _pct(exec_v, 99) / _pct(exec_v, 50) if _pct(exec_v, 50) > 0 else 0
    if tail > 4:
        f.append(Finding("heavy-tail", FACT, WARN, "Heavy execution-time tail",
                         f"exec p99 is {tail:.1f}× the median; p99.9 = {_fmt(_pct(exec_v, 99.9))}. "
                         "The workload is being interrupted or preempted during execution on some activations.",
                         {"p99_over_p50": tail}))

    # --- recommendations -------------------------------------------------------------
    if env == "vm" and (misses or st["episodes"]):
        f.append(Finding("rec-hw", RECOMMEND, INFO, "Repeat on physical hardware",
                         "Run the same configuration on a QNX 8.0 hardware target (e.g. Raspberry Pi 4) to "
                         "separate hypervisor effects from target behaviour. Use --environment=hw."))
    if misses and util < 0.3:
        f.append(Finding("rec-period", RECOMMEND, INFO, "Probe the latency floor",
                         "Utilisation is low, so misses are not caused by the workload's size. Re-run with a longer "
                         "period (e.g. --period-us=10000) and with --engine=nanosleep to see whether misses follow "
                         "the timer mechanism or the platform."))
    if modes:
        f.append(Finding("rec-modes", RECOMMEND, INFO, "Control the execution regimes",
                         "Pin the thread to one CPU (QNX runmask, e.g. `on -C 1`) and repeat; if the modes "
                         "collapse, CPU placement explains them."))
    return f


# --------------------------------------------------------------------------- #
# comparison analysis
# --------------------------------------------------------------------------- #

def analyze_comparison(base: Run, cand: Run, res: CompareResult) -> list[Finding]:
    f: list[Finding] = []
    if res.verdict == "INCONCLUSIVE":
        f.append(Finding("inconclusive", DATA, WARN, "Not enough data for a verdict", "; ".join(res.reasons)))
        return f

    for m in res.metrics:
        name = m.metric.replace("_ns", "")
        sig_tail = m.ci_low > 0 or m.ci_high < 0
        sig_med = m.p50_ci_low > 0 or m.p50_ci_high < 0
        d50 = f"{m.p50_delta_pct:+.1f}%" if m.p50_delta_pct is not None else "n/a"
        dtail = f"{m.delta_pct:+.1f}%" if m.delta_pct is not None else "n/a"
        f.append(Finding(f"delta-{name}", FACT,
                         CRITICAL if m.verdict == "REGRESSION" else (INFO if m.verdict != "IMPROVEMENT" else INFO),
                         f"{name}: {m.verdict.replace('_', ' ').lower()}",
                         f"p50 {_fmt(m.baseline_p50)} → {_fmt(m.candidate_p50)} ({d50}"
                         f"{', significant' if sig_med else ', within noise'}); "
                         f"p{m.percentile:g} {_fmt(m.baseline)} → {_fmt(m.candidate)} ({dtail}"
                         f"{', significant' if sig_tail else ', within noise'}).",
                         {"p50_delta_pct": m.p50_delta_pct, "tail_delta_pct": m.delta_pct,
                          "p50_ci": [m.p50_ci_low, m.p50_ci_high], "tail_ci": [m.ci_low, m.ci_high]}))
        if m.p50_verdict == "REGRESSION" and m.tail_verdict == "IMPROVEMENT":
            f.append(Finding(f"shape-{name}", FACT, WARN, f"{name}: distribution changed shape",
                             "The median got worse while the tail got better: the candidate is uniformly slower "
                             "but less noisy. A tail-only gate would have hidden this regression."))

    if res.miss_verdict != "NO_CHANGE":
        f.append(Finding("delta-misses", FACT, CRITICAL if res.miss_verdict == "REGRESSION" else INFO,
                         f"Deadline-miss rate {res.miss_verdict.lower()}",
                         f"{res.baseline_miss_rate:.2%} → {res.candidate_miss_rate:.2%} "
                         f"({(res.candidate_miss_rate - res.baseline_miss_rate) * 100:+.2f} percentage points).",
                         {"baseline": res.baseline_miss_rate, "candidate": res.candidate_miss_rate}))

    # --- configuration differences: the first thing to explain ------------------------
    bc, cc = base.config, cand.config
    diffs = {k: (bc.get(k), cc.get(k)) for k in ("engine", "workload", "workload_param", "period_ns",
                                                  "deadline_ns", "priority") if bc.get(k) != cc.get(k)}
    exec_m = next((m for m in res.metrics if m.metric == "exec_ns"), None)
    if diffs:
        f.append(Finding("config-diff", FACT, WARN, "Benchmark configuration differs",
                         "; ".join(f"{k}: {a} → {b}" for k, (a, b) in diffs.items()) + ".",
                         {k: list(v) for k, v in diffs.items()}))
        if set(diffs) == {"workload_param"} and exec_m and exec_m.baseline_p50 > 0:
            a, b = diffs["workload_param"]
            if isinstance(a, int) and isinstance(b, int) and a > 0:
                pr = b / a
                er = exec_m.candidate_p50 / exec_m.baseline_p50
                consistent = abs(er - pr) / pr < 0.25
                f.append(Finding("hyp-scaling", HYPOTHESIS, INFO,
                                 "Change is consistent with the workload size change" if consistent
                                 else "Execution change does not track the workload size change",
                                 f"workload_param ×{pr:.2f}; median execution ×{er:.2f}. "
                                 + ("Execution scales roughly linearly with the workload parameter, so the "
                                    "configuration change alone plausibly explains the regression."
                                    if consistent else
                                    "The execution change is not proportional to the parameter change; look for "
                                    "additional causes (environment, code, cache effects)."),
                                 {"param_ratio": pr, "exec_p50_ratio": er}))
    else:
        if res.verdict == "REGRESSION":
            f.append(Finding("hyp-code", HYPOTHESIS, INFO, "Same configuration, different behaviour",
                             "With identical benchmark configuration the change comes from the software under "
                             "test or the environment. Correlate with the commits between the two builds."))
    for k in ("release", "machine", "cycles_per_sec"):
        if base.platform.get(k) != cand.platform.get(k):
            f.append(Finding(f"platform-{k}", DATA, WARN, f"Platform '{k}' differs",
                             f"{base.platform.get(k)} vs {cand.platform.get(k)}: results are not directly comparable."))
    if base.environment != cand.environment:
        f.append(Finding("env-diff", DATA, CRITICAL, "Environments differ",
                         f"{base.environment} vs {cand.environment}: differences may be environmental."))
    if base.header.get("agent_version") != cand.header.get("agent_version"):
        f.append(Finding("agent-diff", DATA, WARN, "Agent versions differ",
                         f"{base.header.get('agent_version')} vs {cand.header.get('agent_version')}."))
    if "vm" in (base.environment, cand.environment):
        f.append(Finding("vm-compare", DATA, INFO, "VM comparison",
                         "Valid as a relative comparison when both runs used the same VM and configuration; "
                         "absolute numbers do not transfer to hardware."))

    # --- noise floor --------------------------------------------------------------
    nf = res.options.get("noise_floor_pct") or {}
    if nf:
        worst = max(nf.items(), key=lambda kv: kv[1])
        f.append(Finding("noise-floor", FACT, INFO, "Thresholds calibrated against measured run-to-run noise",
                         f"Two identical baseline runs ({res.options.get('noise_source')}) differed by up to "
                         f"{worst[1]:.1f}% ({worst[0]}) and {res.options.get('noise_floor_miss', 0) * 100:.2f} pp in "
                         f"miss rate; changes must exceed {res.options.get('noise_floor_miss', 0) * 200:.2f} pp / "
                         "2× the per-metric A/A change to count.",
                         {"floor_pct": nf, "floor_miss": res.options.get("noise_floor_miss")}))

    # --- recommendations -----------------------------------------------------------
    if not nf:
        f.append(Finding("rec-aa", RECOMMEND, INFO, "Calibrate run-to-run noise (A/A test)",
                         "Run the baseline configuration twice and pass the repeat with --aa. Within-run "
                         "statistics cannot see between-run variation; on the QNX VM two identical runs "
                         "differed by several percentage points in miss rate."))
    if diffs:
        f.append(Finding("rec-isolate", RECOMMEND, INFO, "Change one factor at a time",
                         f"The runs differ in {', '.join(diffs)}; to attribute the regression, vary only one "
                         "of these between baseline and candidate."))
    return f


# --------------------------------------------------------------------------- #
# narrative
# --------------------------------------------------------------------------- #

def summarize_comparison(res: CompareResult, findings: list[Finding]) -> str:
    """A short deterministic engineering summary built only from findings."""
    if res.verdict == "INCONCLUSIVE":
        return "Inconclusive: " + "; ".join(res.reasons)
    parts: list[str] = []
    regs = [m for m in res.metrics if m.verdict == "REGRESSION"]
    if res.verdict == "REGRESSION":
        lead = []
        for m in regs:
            if m.p50_verdict == "REGRESSION" and m.p50_delta_pct is not None:
                lead.append(f"{m.metric.replace('_ns', '')} p50 {m.p50_delta_pct:+.1f}%")
            if m.tail_verdict == "REGRESSION" and m.delta_pct is not None:
                lead.append(f"{m.metric.replace('_ns', '')} p{m.percentile:g} {m.delta_pct:+.1f}%")
        parts.append("REGRESSION: " + ", ".join(lead) + (" (95% bootstrap CIs exclude zero)." if lead else "."))
    elif res.verdict == "IMPROVEMENT":
        parts.append("IMPROVEMENT with no statistically significant regression.")
    else:
        parts.append("No statistically significant change beyond the threshold.")
    if res.miss_verdict == "REGRESSION":
        parts.append(f"Deadline misses rose from {res.baseline_miss_rate:.2%} to {res.candidate_miss_rate:.2%}.")
    ids = {x.id for x in findings}
    if "config-diff" in ids:
        cd = next(x for x in findings if x.id == "config-diff")
        parts.append(f"The configuration changed ({cd.detail.rstrip('.')}).")
    hs = next((x for x in findings if x.id == "hyp-scaling"), None)
    if hs:
        ev = hs.evidence
        parts.append(f"Hypothesis: {hs.title.lower()} (workload_param ×{ev['param_ratio']:.2f}, "
                     f"median execution ×{ev['exec_p50_ratio']:.2f}).")
    if "env-diff" in ids or "agent-diff" in ids:
        parts.append("Environment or agent version differ: treat the verdict with caution.")
    if "vm-compare" in ids:
        parts.append("Measured in a VM: relative evidence only.")
    return " ".join(parts)


def findings_to_dicts(findings: list[Finding]) -> list[dict[str, Any]]:
    return [asdict(x) for x in findings]


def finite(x: float) -> float | None:
    return x if isinstance(x, (int, float)) and math.isfinite(x) else None
