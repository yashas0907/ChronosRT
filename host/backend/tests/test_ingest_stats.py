import json
from pathlib import Path

import pytest

from chronosrt.ingest import TelemetryError, load_file, parse_text
from chronosrt.stats import describe, percentile_sorted, period_jitter, summarize
from synth import make_run_text

FIXTURE = Path(__file__).parent / "fixtures" / "agent_format_synthetic.jsonl"


def test_agent_format_fixture_parses():
    run = load_file(FIXTURE)
    assert run.run_id == "fmt-fixture"
    assert len(run.samples) == 3
    assert run.samples[1].miss == 1
    assert len(run.sha256) == 64
    assert not run.is_qnx
    assert any("NOT QNX" in w for w in run.warnings)


def test_synthetic_roundtrip():
    run = parse_text(make_run_text(n=100))
    assert len(run.samples) == 100
    assert run.environment == "synthetic-test"


def _lines(text):
    return text.strip().split("\n")


@pytest.mark.parametrize(
    "mutate, msg",
    [
        (lambda L: L[1:], "sample before header"),
        (lambda L: L[:-1], "no footer"),
        (lambda L: L + [L[1]], "data after footer"),
        (lambda L: [L[0]] + [L[2], L[1]] + L[3:], "seq"),
        (lambda L: L[:1] + ["{not json"] + L[1:], "invalid JSON"),
        (lambda L: L[:1] + [json.dumps({"type": "bogus"})] + L[1:], "unknown record type"),
    ],
)
def test_structural_errors(mutate, msg):
    lines = _lines(make_run_text(n=5))
    with pytest.raises(TelemetryError, match=msg):
        parse_text("\n".join(mutate(lines)))


def test_footer_count_mismatch():
    lines = _lines(make_run_text(n=5))
    footer = json.loads(lines[-1])
    footer["samples"] = 6
    lines[-1] = json.dumps(footer)
    with pytest.raises(TelemetryError, match="footer says 6 samples"):
        parse_text("\n".join(lines))


def test_header_validation():
    lines = _lines(make_run_text(n=5))
    h = json.loads(lines[0])
    h["platform"]["environment"] = "laptop"
    lines[0] = json.dumps(h)
    with pytest.raises(TelemetryError, match="unknown environment"):
        parse_text("\n".join(lines))


def test_bool_is_not_int():
    lines = _lines(make_run_text(n=5))
    s = json.loads(lines[1])
    s["exec_ns"] = True
    lines[1] = json.dumps(s)
    with pytest.raises(TelemetryError, match="integer"):
        parse_text("\n".join(lines))


def test_percentile_matches_numpy_linear():
    v = [1, 2, 3, 4]
    assert percentile_sorted(v, 50) == 2.5
    assert percentile_sorted(v, 90) == pytest.approx(3.7)
    assert percentile_sorted(v, 0) == 1
    assert percentile_sorted(v, 100) == 4
    assert percentile_sorted([7], 99) == 7


def test_describe_and_empty():
    d = describe([10, 20, 30])
    assert d["count"] == 3 and d["mean"] == 20 and d["min"] == 10 and d["max"] == 30
    assert d["stdev"] == pytest.approx(10.0)
    assert describe([])["count"] == 0


def test_period_jitter():
    j = period_jitter([0, 1000, 2100, 2900])
    assert j["min_interval_ns"] == 800 and j["max_interval_ns"] == 1100 and j["jitter_ns"] == 300


def test_summarize_counts_misses_and_streaks():
    run = parse_text(make_run_text(n=100, force_miss_every=10))
    s = summarize(run)
    assert s["misses"] == 10
    assert s["miss_rate"] == pytest.approx(0.1)
    assert s["max_consecutive_misses"] == 1
    assert s["response_ns"]["max"] > s["deadline_ns"]
    assert s["is_qnx"] is False
