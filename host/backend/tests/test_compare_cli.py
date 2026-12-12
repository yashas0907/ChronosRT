from chronosrt.cli import EXIT_INCONCLUSIVE, EXIT_INPUT, EXIT_OK, EXIT_REGRESSION, main
from chronosrt.compare import CompareOptions, compare_runs
from chronosrt.ingest import parse_text
from synth import make_run_text


def run_of(**kw):
    return parse_text(make_run_text(**kw))


def test_identical_distribution_is_no_change():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=2)  # same distribution, different noise
    res = compare_runs(base, cand)
    assert res.verdict == "NO_CHANGE", res.reasons


def test_large_exec_shift_is_regression():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=2, exec_mean_ns=300_000)
    res = compare_runs(base, cand)
    assert res.verdict == "REGRESSION"
    exec_m = next(m for m in res.metrics if m.metric == "exec_ns")
    assert exec_m.verdict == "REGRESSION"
    assert exec_m.ci_low > 0
    assert exec_m.delta_pct > 10


def test_improvement_detected():
    base = run_of(run_id="b", seed=1, exec_mean_ns=300_000)
    cand = run_of(run_id="c", seed=2)
    assert compare_runs(base, cand).verdict == "IMPROVEMENT"


def test_small_shift_below_threshold_is_no_change():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=2, exec_mean_ns=204_000)  # +2%
    assert compare_runs(base, cand, CompareOptions(threshold_pct=10)).verdict == "NO_CHANGE"


def test_new_deadline_misses_are_regression():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=1, force_miss_every=50)
    res = compare_runs(base, cand)
    assert res.miss_verdict == "REGRESSION"
    assert res.verdict == "REGRESSION"
    assert any("miss rate" in r for r in res.reasons)


def test_miss_tolerance():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=1, force_miss_every=100)  # 1% misses
    assert compare_runs(base, cand, CompareOptions(miss_rate_tolerance=0.05, metrics=())).miss_verdict == "NO_CHANGE"


def test_too_few_samples_inconclusive():
    res = compare_runs(run_of(run_id="b", n=10), run_of(run_id="c", n=10))
    assert res.verdict == "INCONCLUSIVE"


def test_config_and_source_warnings():
    base = run_of(run_id="b")
    cand = run_of(run_id="c", workload="mem")
    res = compare_runs(base, cand)
    assert any("workload" in w for w in res.warnings)
    assert any("not QNX" in w for w in res.warnings)


def test_bootstrap_is_deterministic():
    base = run_of(run_id="b", seed=1)
    cand = run_of(run_id="c", seed=2, exec_mean_ns=260_000)
    a = compare_runs(base, cand).to_dict()
    b = compare_runs(base, cand).to_dict()
    assert a == b


# ---------------- CLI ----------------

def _write(tmp_path, name, **kw):
    p = tmp_path / name
    p.write_text(make_run_text(**kw), encoding="utf-8")
    return str(p)


def test_cli_compare_exit_codes(tmp_path, capsys):
    b = _write(tmp_path, "b.jsonl", run_id="b", seed=1)
    same = _write(tmp_path, "s.jsonl", run_id="s", seed=2)
    worse = _write(tmp_path, "w.jsonl", run_id="w", seed=2, exec_mean_ns=300_000)
    assert main(["compare", b, same, "--fail-on-regression"]) == EXIT_OK
    assert main(["compare", b, worse, "--fail-on-regression"]) == EXIT_REGRESSION
    assert "VERDICT   REGRESSION" in capsys.readouterr().out
    assert main(["compare", b, worse]) == EXIT_OK  # report-only without the flag
    few_b = _write(tmp_path, "fb.jsonl", run_id="fb", n=5)
    few_c = _write(tmp_path, "fc.jsonl", run_id="fc", n=5)
    assert main(["compare", few_b, few_c, "--fail-on-regression"]) == EXIT_INCONCLUSIVE


def test_cli_validate_and_summary(tmp_path, capsys):
    good = _write(tmp_path, "g.jsonl", run_id="g")
    bad = tmp_path / "bad.jsonl"
    bad.write_text('{"type":"header"}\n', encoding="utf-8")
    assert main(["validate", good]) == EXIT_OK
    assert main(["validate", good, str(bad)]) == EXIT_INPUT
    assert main(["summary", good]) == EXIT_OK
    out = capsys.readouterr().out
    assert "response_ns" in out and "NOT QNX" in out
    assert main(["summary", str(tmp_path / "missing.jsonl")]) == EXIT_INPUT


def test_cli_ingest_and_compare_by_run_id(tmp_path, capsys):
    db = str(tmp_path / "t.db")
    b = _write(tmp_path, "b.jsonl", run_id="rb", seed=1)
    c = _write(tmp_path, "c.jsonl", run_id="rc", seed=2, exec_mean_ns=300_000)
    assert main(["--db", db, "ingest", b, c]) == EXIT_OK
    assert main(["--db", db, "ingest", b]) == EXIT_OK  # duplicate is skipped, not an error
    assert "SKIP" in capsys.readouterr().err
    assert main(["--db", db, "compare", "rb", "rc", "--fail-on-regression"]) == EXIT_REGRESSION


def test_median_shift_is_regression_even_if_tail_improves():
    # Noisy baseline tail (wide sd) vs a uniformly heavier but tighter candidate:
    # p99 drops, p50 rises ~30%. Must be REGRESSION, never IMPROVEMENT.
    base = parse_text(make_run_text("b", exec_mean_ns=200_000, exec_sd_ns=50_000, seed=1))
    cand = parse_text(make_run_text("c", exec_mean_ns=260_000, exec_sd_ns=5_000, seed=2))
    res = compare_runs(base, cand)
    exec_res = next(m for m in res.metrics if m.metric == "exec_ns")
    assert exec_res.candidate < exec_res.baseline  # tail improved
    assert exec_res.verdict == "REGRESSION"
    assert res.verdict == "REGRESSION"
    assert any("exec_ns p50" in r for r in res.reasons)
    assert any("opposite directions" in w for w in res.warnings)
