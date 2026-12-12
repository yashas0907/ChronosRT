"""Skipped releases (coalesced timer pulses), introduced with agent 0.2.0."""

import json
from pathlib import Path

import pytest

from chronosrt.compare import compare_runs
from chronosrt.db import RunStore
from chronosrt.ingest import TelemetryError, load_file, parse_text
from chronosrt.stats import summarize
from synth import make_run_text

RUNS = Path(__file__).resolve().parents[3] / "runs"


def test_skipped_counted_in_effective_miss_rate():
    run = parse_text(make_run_text(n=100, skip_every=10))
    s = summarize(run)
    assert s["skipped_releases"] == 9          # k = 10, 20, ..., 90
    assert s["releases_due"] == 109
    assert s["misses"] == 0
    assert s["effective_miss_rate"] == pytest.approx(9 / 109)
    assert any("no activation of their own" in w for w in run.warnings)


def test_footer_skipped_mismatch_rejected():
    lines = make_run_text(n=20, skip_every=5).strip().split("\n")
    footer = json.loads(lines[-1])
    footer["skipped_releases"] += 1
    lines[-1] = json.dumps(footer)
    with pytest.raises(TelemetryError, match="skipped releases"):
        parse_text("\n".join(lines))


def test_negative_skipped_rejected():
    lines = make_run_text(n=5, skip_every=2).strip().split("\n")
    s = json.loads(lines[1])
    s["skipped"] = -1
    lines[1] = json.dumps(s)
    with pytest.raises(TelemetryError, match="skipped"):
        parse_text("\n".join(lines))


def test_new_skipped_releases_are_a_regression():
    base = parse_text(make_run_text(run_id="b", seed=1))
    cand = parse_text(make_run_text(run_id="c", seed=1, skip_every=25))
    res = compare_runs(base, cand)
    assert res.miss_verdict == "REGRESSION"
    assert res.verdict == "REGRESSION"


def test_db_roundtrip_keeps_skipped(tmp_path):
    store = RunStore(tmp_path / "s.db")
    store.add_run(parse_text(make_run_text(run_id="x", n=50, skip_every=7)))
    loaded = store.load_run("x")
    assert sum(s.skipped for s in loaded.samples) == 7


def test_db_migrates_pre_skipped_schema(tmp_path):
    import sqlite3

    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.executescript(
        "CREATE TABLE samples (run_pk INTEGER, seq INTEGER, release_ns INTEGER, wake_ns INTEGER, end_ns INTEGER,"
        " latency_ns INTEGER, exec_ns INTEGER, response_ns INTEGER, miss INTEGER, PRIMARY KEY (run_pk, seq));"
    )
    con.close()
    RunStore(path).close()
    cols = {r[1] for r in sqlite3.connect(path).execute("PRAGMA table_info(samples)")}
    assert "skipped" in cols


@pytest.mark.skipif(not (RUNS / "20261206T154220Z-smoke.jsonl").exists(), reason="genuine QNX evidence not present")
def test_genuine_pre_fix_qnx_run_is_flagged():
    """The first real QNX run (agent 0.1.0, pulse engine) must carry the coalescing caveat."""
    run = load_file(RUNS / "20261206T154220Z-smoke.jsonl")
    assert run.is_qnx and run.environment == "vm"
    assert any("pre-0.2.0 agent" in w for w in run.warnings)


def test_genuine_0_2_pulse_run_is_flagged():
    path = RUNS / "20261206T154624Z-baseline.jsonl"
    if not path.exists():
        pytest.skip("genuine QNX run not present")
    run = load_file(path)
    assert run.is_qnx and run.environment == "vm"
    assert any("agent 0.2.x pulse engine" in w for w in run.warnings)
