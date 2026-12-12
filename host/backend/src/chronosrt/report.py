"""One evaluation path for CLI, API and dashboard, plus report rendering.

`evaluate()` is the only place a baseline/candidate verdict is produced, so the
CLI gate, the HTTP API and exported reports can never disagree.
"""

from __future__ import annotations

from typing import Any
from xml.sax.saxutils import escape

from . import __version__
from .compare import NOISE_FACTOR, CompareOptions, calibrate_noise, compare_runs
from .ingest import Run
from .insights import analyze_comparison, analyze_run, findings_to_dicts, summarize_comparison
from .provenance import verify
from .stats import summarize

EXIT_OK, EXIT_REGRESSION, EXIT_INCONCLUSIVE = 0, 1, 3


def gate_exit_code(verdict: str) -> int:
    return {"REGRESSION": EXIT_REGRESSION, "INCONCLUSIVE": EXIT_INCONCLUSIVE}.get(verdict, EXIT_OK)


def reproduce_command(base_ref: str, cand_ref: str, opts: CompareOptions, aa_ref: str | None = None) -> str:
    cmd = f"chronos gate {base_ref} {cand_ref}"
    if aa_ref:
        cmd += f" --aa {aa_ref}"
    if opts.percentile != 99.0:
        cmd += f" --percentile {opts.percentile:g}"
    if opts.threshold_pct != 10.0:
        cmd += f" --threshold-pct {opts.threshold_pct:g}"
    if opts.miss_rate_tolerance != 0.0:
        cmd += f" --miss-rate-tolerance {opts.miss_rate_tolerance:g}"
    return cmd


def evaluate(base: Run, cand: Run, opts: CompareOptions | None = None, *,
             base_integrity: dict[str, Any] | None = None, cand_integrity: dict[str, Any] | None = None,
             base_ref: str | None = None, cand_ref: str | None = None,
             aa: Run | None = None, aa_ref: str | None = None) -> dict[str, Any]:
    opts = opts or CompareOptions()
    if aa is not None:
        opts = calibrate_noise(base, aa, opts)
    res = compare_runs(base, cand, opts)
    findings = analyze_comparison(base, cand, res)
    out = res.to_dict()
    out["noise"] = ({"calibrated": True, "source": opts.noise_source, "factor": NOISE_FACTOR,
                     "floor_pct": opts.noise_floor_pct, "floor_miss": opts.noise_floor_miss,
                     "repeat_run_id": aa.run_id}
                    if aa is not None else {"calibrated": False, "factor": NOISE_FACTOR})
    bi = base_integrity or verify(base, None)
    ci = cand_integrity or verify(cand, None)
    out["integrity"] = {"baseline": bi, "candidate": ci}
    out["intelligence"] = {"summary": summarize_comparison(res, findings), "findings": findings_to_dicts(findings),
                           "engine": f"chronos-intelligence (deterministic) {__version__}"}
    out["gate"] = {
        "exit_code": gate_exit_code(res.verdict),
        "outcome": {"REGRESSION": "FAIL", "INCONCLUSIVE": "INCONCLUSIVE"}.get(res.verdict, "PASS"),
        "command": reproduce_command(base_ref or base.run_id, cand_ref or cand.run_id, opts,
                                     (aa_ref or aa.run_id) if aa is not None else None),
        "evidence": ("genuine QNX" if bi.get("genuine_qnx") and ci.get("genuine_qnx") else "NOT genuine QNX (demo data)"),
    }
    return out


def explain_run(run: Run, integrity: dict[str, Any] | None = None) -> dict[str, Any]:
    integrity = integrity or verify(run, None)
    return {"run_id": run.run_id, "integrity": integrity,
            "findings": findings_to_dicts(analyze_run(run, integrity)),
            "engine": f"chronos-intelligence (deterministic) {__version__}"}


# --------------------------------------------------------------------------- #
# Markdown
# --------------------------------------------------------------------------- #

def _ns(v: Any) -> str:
    if v is None:
        return "–"
    v = float(v)
    if abs(v) >= 1e6:
        return f"{v / 1e6:.3f} ms"
    if abs(v) >= 1e3:
        return f"{v / 1e3:.2f} µs"
    return f"{v:.0f} ns"


def _pct(v: Any) -> str:
    return "n/a" if v is None else f"{v:+.1f}%"


_KIND_LABEL = {"fact": "Measured facts", "hypothesis": "Hypotheses (consistent with the evidence, not proven)",
               "data-quality": "Data quality", "recommendation": "Recommended experiments"}


def _findings_md(findings: list[dict[str, Any]]) -> list[str]:
    out: list[str] = []
    for kind in ("fact", "hypothesis", "data-quality", "recommendation"):
        items = [f for f in findings if f["kind"] == kind]
        if not items:
            continue
        out.append(f"### {_KIND_LABEL[kind]}")
        out.append("")
        for f in items:
            out.append(f"- **{f['title']}** ({f['severity']}): {f['detail']}")
        out.append("")
    return out


def _integrity_md(name: str, integ: dict[str, Any]) -> list[str]:
    out = [f"**{name}**: `{integ.get('status')}` (source: {integ.get('source')})", "",
           "| Check | Status | Detail |", "|---|---|---|"]
    for c in integ.get("checks", []):
        out.append(f"| {c['check']} | {c['status']} | {c['detail'].replace('|', '/')} |")
    out.append("")
    return out


def _run_block(run: Run) -> list[str]:
    s = summarize(run)
    p, c, b = run.platform, run.config, run.header.get("build") or {}
    rows = [
        ("Run id", run.run_id), ("Label", run.label), ("Created (UTC)", run.header.get("created_utc")),
        ("Target", f"{p.get('os')} {p.get('release')} {p.get('machine')} · {p.get('cpu_count')} CPU · "
                   f"{p.get('cycles_per_sec')} cycles/s"),
        ("Environment", run.environment), ("Agent", f"{run.header.get('agent_version')} (build {b.get('commit', 'n/a')})"),
        ("Engine / workload", f"{c['engine']} / {c['workload']} (param {c['workload_param']})"),
        ("Period / deadline", f"{_ns(c['period_ns'])} / {_ns(c['deadline_ns'])}"),
        ("Samples (warm-up)", f"{s['samples']} ({c.get('warmup')})"),
        ("Priority", f"SCHED_FIFO {c.get('priority')} (applied: {c.get('priority_applied')})"),
        ("Deadline misses", f"{s['misses']} ({s['miss_rate']:.2%}); longest streak {s['max_consecutive_misses']}"),
        ("Telemetry SHA256", f"`{run.sha256}`"),
    ]
    out = ["| | |", "|---|---|"] + [f"| {k} | {v} |" for k, v in rows] + [""]
    out += ["| Metric | min | p50 | p99 | p99.9 | max |", "|---|---|---|---|---|---|"]
    for m in ("exec_ns", "latency_ns", "response_ns"):
        d = s[m]
        out.append(f"| {m} | {_ns(d['min'])} | {_ns(d['p50'])} | {_ns(d['p99'])} | {_ns(d['p99_9'])} | {_ns(d['max'])} |")
    out.append("")
    return out


def _banner(genuine: bool, env_vm: bool) -> list[str]:
    if not genuine:
        return ["> **NOT QNX EVIDENCE.** This report uses synthetic or simulated data to demonstrate the tooling.", ""]
    if env_vm:
        return ["> **Genuine QNX 8.0 data, measured in a virtual machine.** Valid for relative comparison under "
                "identical conditions; not evidence of hardware real-time performance.", ""]
    return ["> **Genuine QNX 8.0 data from physical hardware.**", ""]


def compare_markdown(base: Run, cand: Run, ev: dict[str, Any]) -> str:
    bi, ci = ev["integrity"]["baseline"], ev["integrity"]["candidate"]
    genuine = bool(bi.get("genuine_qnx") and ci.get("genuine_qnx"))
    out = [f"# ChronosRT regression report: {ev['verdict']}", ""]
    out += _banner(genuine, "vm" in (base.environment, cand.environment))
    out += [f"**Baseline** `{base.run_id}` → **Candidate** `{cand.run_id}`", "",
            f"**Gate:** {ev['gate']['outcome']} (exit code {ev['gate']['exit_code']})  ", "",
            "## Summary", "", ev["intelligence"]["summary"], "", "## Statistics", "",
            f"Rule: a metric regresses when its p{ev['options']['percentile']:g} or p50 grows by more than "
            f"{ev['options']['threshold_pct']:g}% (or the A/A noise floor, if calibrated) **and** the 95% confidence "
            f"interval of the change excludes zero. Intervals come from a circular block bootstrap "
            f"({ev['options']['bootstrap_iterations']} resamples, blocks of {ev['block_length'].get('baseline', '–')} "
            f"activations, seed {ev['options']['seed']}), which preserves bursts of consecutive misses.", "",
            "| Metric | Stat | Baseline | Candidate | Δ | 95% CI of Δ | Verdict |", "|---|---|---|---|---|---|---|"]
    for m in ev["metrics"]:
        out.append(f"| {m['metric']} | p{m['percentile']:g} | {_ns(m['baseline'])} | {_ns(m['candidate'])} | "
                   f"{_pct(m['delta_pct'])} | [{_ns(m['ci_low'])}, {_ns(m['ci_high'])}] | {m['tail_verdict']} |")
        out.append(f"| | p50 | {_ns(m['baseline_p50'])} | {_ns(m['candidate_p50'])} | {_pct(m['p50_delta_pct'])} | "
                   f"[{_ns(m['p50_ci_low'])}, {_ns(m['p50_ci_high'])}] | {m['p50_verdict']} |")
    out += ["", f"Effective deadline-miss rate: {ev['baseline_miss_rate']:.2%} → {ev['candidate_miss_rate']:.2%} "
            f"({ev['miss_verdict']}; 95% CI of change [{ev['miss_ci_low']:+.2%}, {ev['miss_ci_high']:+.2%}], "
            f"tolerance {ev['miss_tolerance']:.2%})", ""]
    nz = ev.get("noise", {})
    if nz.get("calibrated"):
        out += ["**A/A noise floor** (from two identical runs, " + nz["source"] + f"; thresholds = max(user threshold, "
                f"{nz['factor']:g} × A/A change)):", "",
                "| Metric | A/A change | Effective threshold |", "|---|---|---|"]
        for m in ev["metrics"]:
            for stat, thr in ((f"p{m['percentile']:g}", m["tail_threshold_pct"]), ("p50", m["p50_threshold_pct"])):
                fl = nz["floor_pct"].get(f"{m['metric']}@{stat}", 0.0)
                out.append(f"| {m['metric']} {stat} | {fl:.1f}% | {thr:.1f}% |")
        out += [f"| deadline-miss rate | {nz['floor_miss'] * 100:.2f} pp | {ev['miss_tolerance'] * 100:.2f} pp |", ""]
    else:
        out += ["_No A/A calibration: thresholds do not account for run-to-run noise. Re-run with "
                "`--aa <repeat-of-baseline>` to calibrate._", ""]
    if ev["reasons"]:
        out += ["**Reasons:**", ""] + [f"- {r}" for r in ev["reasons"]] + [""]
    if ev["warnings"]:
        out += ["**Comparability warnings:**", ""] + [f"- {w}" for w in ev["warnings"]] + [""]
    out += ["## Chronos Intelligence", "",
            "Deterministic, host-side analysis. Facts are measured; hypotheses are explanations consistent with "
            "the evidence, not proven causes.", ""]
    out += _findings_md(ev["intelligence"]["findings"])
    out += ["## Baseline", ""] + _run_block(base) + ["## Candidate", ""] + _run_block(cand)
    out += ["## Provenance and integrity", ""] + _integrity_md("Baseline", bi) + _integrity_md("Candidate", ci)
    out += ["## Reproduce", "", "```", ev["gate"]["command"],
            "```", "", f"_Generated by ChronosRT {__version__}. Analysis ran on the host after collection; nothing "
            "here influenced the measurements._", ""]
    return "\n".join(out)


def run_markdown(run: Run, explained: dict[str, Any]) -> str:
    integ = explained["integrity"]
    out = [f"# ChronosRT run report: {run.run_id}", ""]
    out += _banner(bool(integ.get("genuine_qnx")), run.environment == "vm")
    out += _run_block(run)
    out += ["## Chronos Intelligence", ""] + _findings_md(explained["findings"])
    out += ["## Provenance and integrity", ""] + _integrity_md("Run", integ)
    out += [f"_Generated by ChronosRT {__version__}._", ""]
    return "\n".join(out)


def junit_xml(ev: dict[str, Any]) -> str:
    """One testcase per metric plus deadline misses; failures for regressions."""
    cases: list[str] = []
    failures = 0
    for m in ev["metrics"]:
        name = f"{m['metric']} p50/p{m['percentile']:g}"
        if m["verdict"] == "REGRESSION":
            failures += 1
            msg = (f"p50 {_pct(m['p50_delta_pct'])}, p{m['percentile']:g} {_pct(m['delta_pct'])}")
            cases.append(f'<testcase classname="chronosrt" name="{escape(name)}"><failure message="{escape(msg)}"/></testcase>')
        else:
            cases.append(f'<testcase classname="chronosrt" name="{escape(name)}"/>')
    if ev["miss_verdict"] == "REGRESSION":
        failures += 1
        msg = f"{ev['baseline_miss_rate']:.2%} -> {ev['candidate_miss_rate']:.2%}"
        cases.append(f'<testcase classname="chronosrt" name="deadline misses"><failure message="{escape(msg)}"/></testcase>')
    else:
        cases.append('<testcase classname="chronosrt" name="deadline misses"/>')
    if ev["verdict"] == "INCONCLUSIVE":
        cases = ['<testcase classname="chronosrt" name="comparison"><skipped message="inconclusive"/></testcase>']
        failures = 0
    name = escape(f"{ev['baseline_run_id']} vs {ev['candidate_run_id']}")
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="{name}" tests="{len(cases)}" '
            f'failures="{failures}">\n  ' + "\n  ".join(cases) + "\n</testsuite>\n")
