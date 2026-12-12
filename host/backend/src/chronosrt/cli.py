"""`chronos` command-line interface.

Exit codes (designed for CI gating):
  0  success / no regression (gate PASS)
  1  regression detected (`gate`, or `compare --fail-on-regression`);
     integrity check failed (`verify`)
  2  invalid input or usage error
  3  comparison inconclusive (`gate`, or `compare --fail-on-regression`)
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Sequence

from .compare import CompareOptions, compare_runs
from .db import DuplicateRunError, RunStore
from .ingest import Run, TelemetryError, load_file
from .provenance import load_sidecar, verify
from .report import compare_markdown, evaluate, explain_run, junit_xml, run_markdown
from .stats import METRICS, summarize

EXIT_OK, EXIT_REGRESSION, EXIT_INPUT, EXIT_INCONCLUSIVE = 0, 1, 2, 3


def _fmt_ns(v: Any) -> str:
    if v is None:
        return "-"
    v = float(v)
    if abs(v) >= 1e6:
        return f"{v / 1e6:.3f} ms"
    if abs(v) >= 1e3:
        return f"{v / 1e3:.2f} us"
    return f"{v:.0f} ns"


def _load(ref: str, db: str | None) -> Run:
    p = Path(ref)
    if p.exists():
        return load_file(p)
    if db:
        run = RunStore(db).load_run(ref)
        if run is not None:
            return run
    raise TelemetryError(f"{ref}: no such file" + (" or run id in database" if db else ""))


def _print_summary(s: dict[str, Any], out) -> None:
    print(f"run       {s['run_id']}  label={s['label']!r}", file=out)
    print(f"source    os={s['os']} environment={s['environment']} engine={s['engine']} workload={s['workload']}", file=out)
    print(f"timing    period={_fmt_ns(s['period_ns'])} deadline={_fmt_ns(s['deadline_ns'])} samples={s['samples']}", file=out)
    print(f"deadline  misses={s['misses']} ({s['miss_rate']:.4%}), longest miss streak={s['max_consecutive_misses']}", file=out)
    print(f"releases  due={s['releases_due']} skipped(no activation)={s['skipped_releases']} "
          f"effective miss rate={s['effective_miss_rate']:.4%}", file=out)
    print(f"{'metric':<12}{'min':>12}{'p50':>12}{'p99':>12}{'p99.9':>12}{'max':>12}{'stdev':>12}", file=out)
    for m in METRICS:
        d = s[m]
        print(f"{m:<12}" + "".join(f"{_fmt_ns(d[k]):>12}" for k in ("min", "p50", "p99", "p99_9", "max", "stdev")), file=out)
    print(f"period    jitter={_fmt_ns(s['period']['jitter_ns'])} interval stdev={_fmt_ns(s['period']['interval_stdev_ns'])}", file=out)
    for w in s["warnings"]:
        print(f"WARNING   {w}", file=out)


def cmd_validate(args) -> int:
    rc = EXIT_OK
    for f in args.files:
        try:
            run = load_file(f)
            print(f"OK    {f}  run_id={run.run_id} samples={len(run.samples)} environment={run.environment}")
        except (TelemetryError, OSError) as exc:
            print(f"FAIL  {f}  {exc}", file=sys.stderr)
            rc = EXIT_INPUT
    return rc


def cmd_summary(args) -> int:
    run = _load(args.run, args.db)
    s = summarize(run)
    if args.json:
        print(json.dumps(s, indent=2))
    else:
        _print_summary(s, sys.stdout)
    return EXIT_OK


def cmd_compare(args) -> int:
    base = _load(args.baseline, args.db)
    cand = _load(args.candidate, args.db)
    opts = CompareOptions(percentile=args.percentile, threshold_pct=args.threshold_pct,
                          miss_rate_tolerance=args.miss_rate_tolerance, seed=args.seed)
    res = compare_runs(base, cand, opts)
    if args.json:
        print(json.dumps(res.to_dict(), indent=2))
    else:
        print(f"baseline  {res.baseline_run_id}")
        print(f"candidate {res.candidate_run_id}")
        print(f"{'metric':<12}{'stat':>6}{'baseline':>12}{'candidate':>12}{'delta':>10}{'95% CI (delta)':>28}  verdict")
        for m in res.metrics:
            rows = [(f"p{opts.percentile:g}", m.baseline, m.candidate, m.delta_pct, m.ci_low, m.ci_high, m.tail_verdict)]
            if opts.percentile != 50.0:
                rows.append(("p50", m.baseline_p50, m.candidate_p50, m.p50_delta_pct, m.p50_ci_low, m.p50_ci_high, m.p50_verdict))
            for j, (stat, b, c, dp, lo, hi, v) in enumerate(rows):
                pct = f"{dp:+.1f}%" if dp is not None else "n/a"
                ci = f"[{_fmt_ns(lo)}, {_fmt_ns(hi)}]"
                name = m.metric if j == 0 else ""
                print(f"{name:<12}{stat:>6}{_fmt_ns(b):>12}{_fmt_ns(c):>12}{pct:>10}{ci:>28}  {v}")
            print(f"{'':<12}{'=>':>6}{'':>62}  {m.verdict}")
        print(f"misses    {res.baseline_miss_rate:.4%} -> {res.candidate_miss_rate:.4%}  {res.miss_verdict}")
        for r in res.reasons:
            print(f"REASON    {r}")
        for w in res.warnings:
            print(f"WARNING   {w}")
        print(f"VERDICT   {res.verdict}")
    if args.fail_on_regression:
        if res.verdict == "REGRESSION":
            return EXIT_REGRESSION
        if res.verdict == "INCONCLUSIVE":
            return EXIT_INCONCLUSIVE
    return EXIT_OK


def _load_verified(ref: str, db: str | None) -> tuple[Run, dict[str, Any]]:
    """Load a run (file or run id) together with its integrity verification."""
    p = Path(ref)
    if p.exists():
        run = load_file(p)
        return run, verify(run, load_sidecar(p))
    if db:
        store = RunStore(db)
        run = store.load_run(ref)
        if run is not None:
            return run, store.get_integrity(ref) or verify(run, None)
    raise TelemetryError(f"{ref}: no such file" + (" or run id in database" if db else ""))


def cmd_verify(args) -> int:
    rc = EXIT_OK
    for f in args.files:
        try:
            run, integ = _load_verified(f, args.db)
        except (TelemetryError, OSError) as exc:
            print(f"FAIL  {f}  {exc}", file=sys.stderr)
            rc = EXIT_INPUT
            continue
        print(f"{integ['status'].upper():<24}{run.run_id}  source={integ['source']}")
        for c in integ["checks"]:
            print(f"   {c['status']:<5} {c['check']:<18} {c['detail']}")
        if integ["status"] == "failed" and rc == EXIT_OK:
            rc = EXIT_REGRESSION
    return rc


def _print_findings(findings: list[dict[str, Any]]) -> None:
    tag = {"fact": "FACT", "hypothesis": "HYPOTHESIS", "data-quality": "DATA", "recommendation": "TRY"}
    for f in findings:
        print(f"{tag[f['kind']]:<11}[{f['severity']}] {f['title']}: {f['detail']}")


def cmd_explain(args) -> int:
    if args.candidate is None:
        run, integ = _load_verified(args.baseline, args.db)
        ex = explain_run(run, integ)
        if args.json:
            print(json.dumps(ex, indent=2))
        else:
            print(f"Chronos Intelligence · run {run.run_id} · integrity {integ['status']}")
            _print_findings(ex["findings"])
        return EXIT_OK
    b, bi = _load_verified(args.baseline, args.db)
    c, ci = _load_verified(args.candidate, args.db)
    aa = _load_verified(args.aa, args.db)[0] if args.aa else None
    ev = evaluate(b, c, base_integrity=bi, cand_integrity=ci, base_ref=args.baseline, cand_ref=args.candidate,
                  aa=aa, aa_ref=args.aa)
    if args.json:
        print(json.dumps(ev["intelligence"], indent=2))
    else:
        print(f"Chronos Intelligence · {b.run_id} → {c.run_id}")
        print(f"SUMMARY    {ev['intelligence']['summary']}")
        _print_findings(ev["intelligence"]["findings"])
    return EXIT_OK


def cmd_report(args) -> int:
    b, bi = _load_verified(args.baseline, args.db)
    if args.candidate is None:
        text = run_markdown(b, explain_run(b, bi))
    else:
        c, ci = _load_verified(args.candidate, args.db)
        aa = _load_verified(args.aa, args.db)[0] if args.aa else None
        ev = evaluate(b, c, base_integrity=bi, cand_integrity=ci, base_ref=args.baseline, cand_ref=args.candidate,
                      aa=aa, aa_ref=args.aa)
        text = compare_markdown(b, c, ev)
    if args.output:
        Path(args.output).write_text(text, encoding="utf-8")
        print(f"wrote {args.output}")
    else:
        print(text)
    return EXIT_OK


def cmd_gate(args) -> int:
    b, bi = _load_verified(args.baseline, args.db)
    c, ci = _load_verified(args.candidate, args.db)
    opts = CompareOptions(percentile=args.percentile, threshold_pct=args.threshold_pct,
                          miss_rate_tolerance=args.miss_rate_tolerance, seed=args.seed)
    aa = _load_verified(args.aa, args.db)[0] if args.aa else None
    ev = evaluate(b, c, opts, base_integrity=bi, cand_integrity=ci, base_ref=args.baseline, cand_ref=args.candidate,
                  aa=aa, aa_ref=args.aa)
    g = ev["gate"]
    print(f"ChronosRT gate  {b.run_id} -> {c.run_id}")
    for m in ev["metrics"]:
        p50 = f"{m['p50_delta_pct']:+.1f}%" if m["p50_delta_pct"] is not None else "n/a"
        tail = f"{m['delta_pct']:+.1f}%" if m["delta_pct"] is not None else "n/a"
        print(f"  {m['metric']:<12} p50 {p50:>9}  p{m['percentile']:g} {tail:>9}  {m['verdict']:<12}"
              f"threshold p50 {m['p50_threshold_pct']:.1f}% / p{m['percentile']:g} {m['tail_threshold_pct']:.1f}%")
    print(f"  {'misses':<12} {ev['baseline_miss_rate']:.2%} -> {ev['candidate_miss_rate']:.2%}  {ev['miss_verdict']:<12}"
          f"CI [{ev['miss_ci_low']:+.2%}, {ev['miss_ci_high']:+.2%}] tolerance {ev['miss_tolerance']:.2%}")
    nz = ev["noise"]
    print(f"noise     {'A/A-calibrated from ' + nz['source'] if nz['calibrated'] else 'not calibrated (pass --aa <repeat of baseline>)'}")
    print(f"evidence  {g['evidence']}")
    print(f"summary   {ev['intelligence']['summary']}")
    print(f"GATE      {g['outcome']} ({ev['verdict']}) exit={g['exit_code']}")
    if args.report:
        Path(args.report).write_text(compare_markdown(b, c, ev), encoding="utf-8")
        print(f"report    {args.report}")
    if args.junit:
        Path(args.junit).write_text(junit_xml(ev), encoding="utf-8")
        print(f"junit     {args.junit}")
    if args.record:
        if not args.db:
            raise TelemetryError("--record needs --db")
        RunStore(args.db).add_gate(b.run_id, c.run_id, ev["verdict"], g["exit_code"], "cli",
                                   ev["intelligence"]["summary"], ev)
    return g["exit_code"]


def cmd_ingest(args) -> int:
    store = RunStore(args.db)
    rc = EXIT_OK
    for f in args.files:
        try:
            run = load_file(f)
            integ = verify(run, load_sidecar(f))
            meta = store.add_run(run, integ)
            print(f"INGESTED {f} -> {meta['run_id']} (integrity: {integ['status']}, source: {integ['source']})")
        except DuplicateRunError as exc:
            print(f"SKIP     {f}: {exc}", file=sys.stderr)
        except (TelemetryError, OSError) as exc:
            print(f"FAIL     {f}: {exc}", file=sys.stderr)
            rc = EXIT_INPUT
    return rc


def cmd_demo(args) -> int:
    from .demo import seed

    return seed(args.db, args.runs, synthetic=not args.no_synthetic)


def cmd_serve(args) -> int:  # pragma: no cover - starts a server
    import uvicorn

    from .api import create_app

    uvicorn.run(create_app(args.db), host=args.host, port=args.port)
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="chronos", description="ChronosRT timing analysis and regression gate")
    p.add_argument("--db", default=None, help="SQLite database path (for ingest/serve, or to resolve run ids)")
    sub = p.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("validate", help="validate telemetry JSONL files")
    v.add_argument("files", nargs="+")
    v.set_defaults(func=cmd_validate)

    s = sub.add_parser("summary", help="print statistics for a run (file or run id)")
    s.add_argument("run")
    s.add_argument("--json", action="store_true")
    s.set_defaults(func=cmd_summary)

    c = sub.add_parser("compare", help="compare baseline vs candidate runs")
    c.add_argument("baseline")
    c.add_argument("candidate")
    c.add_argument("--percentile", type=float, default=99.0)
    c.add_argument("--threshold-pct", type=float, default=10.0)
    c.add_argument("--miss-rate-tolerance", type=float, default=0.0)
    c.add_argument("--seed", type=int, default=1234)
    c.add_argument("--json", action="store_true")
    c.add_argument("--fail-on-regression", action="store_true", help="exit 1 on REGRESSION, 3 on INCONCLUSIVE")
    c.set_defaults(func=cmd_compare)

    vf = sub.add_parser("verify", help="verify provenance and integrity (SHA256, binary identity, source)")
    vf.add_argument("files", nargs="+")
    vf.set_defaults(func=cmd_verify)

    ex = sub.add_parser("explain", help="Chronos Intelligence: explain a run, or a baseline/candidate comparison")
    ex.add_argument("baseline")
    ex.add_argument("candidate", nargs="?")
    ex.add_argument("--aa", help="a repeat of the baseline (A/A) to calibrate run-to-run noise")
    ex.add_argument("--json", action="store_true")
    ex.set_defaults(func=cmd_explain)

    rp = sub.add_parser("report", help="Markdown report for a run, or for a baseline/candidate comparison")
    rp.add_argument("baseline")
    rp.add_argument("candidate", nargs="?")
    rp.add_argument("--aa", help="a repeat of the baseline (A/A) to calibrate run-to-run noise")
    rp.add_argument("-o", "--output")
    rp.set_defaults(func=cmd_report)

    g = sub.add_parser("gate", help="CI regression gate: exit 0 PASS, 1 REGRESSION, 3 INCONCLUSIVE")
    g.add_argument("baseline")
    g.add_argument("candidate")
    g.add_argument("--percentile", type=float, default=99.0)
    g.add_argument("--threshold-pct", type=float, default=10.0)
    g.add_argument("--miss-rate-tolerance", type=float, default=0.0)
    g.add_argument("--seed", type=int, default=1234)
    g.add_argument("--aa", help="a repeat of the baseline (A/A): thresholds become max(threshold, 2x A/A change)")
    g.add_argument("--report", help="write a Markdown report")
    g.add_argument("--junit", help="write a JUnit XML result for CI systems")
    g.add_argument("--record", action="store_true", help="store the outcome in the gate history (needs --db)")
    g.set_defaults(func=cmd_gate)

    dm = sub.add_parser("demo", help="load genuine QNX runs (+ labelled synthetic scenarios) into a database")
    dm.add_argument("--runs", default=None, help="folder with *.jsonl evidence (default: <repo>/runs)")
    dm.add_argument("--no-synthetic", action="store_true", help="load only genuine target data")
    dm.set_defaults(func=cmd_demo)

    i = sub.add_parser("ingest", help="store runs in the SQLite database (verifies .provenance.txt sidecars)")
    i.add_argument("files", nargs="+")
    i.set_defaults(func=cmd_ingest)

    sv = sub.add_parser("serve", help="run the HTTP API")
    sv.add_argument("--host", default="127.0.0.1")
    sv.add_argument("--port", type=int, default=8000)
    sv.set_defaults(func=cmd_serve)
    return p


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252 (µ, →)
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (ValueError, OSError):  # pragma: no cover
                pass
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.cmd in ("ingest", "serve", "demo") and not args.db:
        args.db = str(Path("data") / "chronosrt.db")
    try:
        return args.func(args)
    except (TelemetryError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_INPUT


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
