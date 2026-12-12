"""Chronos Intelligence, provenance verification, reports, gate and demo seeding."""

from __future__ import annotations

import json
import random
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from chronosrt.api import create_app
from chronosrt.cli import main
from chronosrt.compare import compare_runs
from chronosrt.db import RunStore
from chronosrt.demo import seed
from chronosrt.ingest import load_file, parse_text
from chronosrt.insights import analyze_comparison, analyze_run, find_modes, miss_bursts, stall_episodes
from chronosrt.provenance import load_sidecar, parse_provenance, verify
from chronosrt.report import compare_markdown, evaluate, junit_xml
from synth import make_run_text

RUNS = Path(__file__).resolve().parents[3] / "runs"
GENUINE_B = RUNS / "20261206T155108Z-baseline-v3.jsonl"
GENUINE_C = RUNS / "20261206T155116Z-candidate-v3.jsonl"
needs_genuine = pytest.mark.skipif(not GENUINE_B.exists(), reason="genuine QNX evidence not present")


def kinds(findings):
    return {f.id: f.kind for f in findings}


# ---------------------------------------------------------------- helpers ---

def test_find_modes_detects_two_clusters_and_rejects_one():
    rng = random.Random(1)
    two = [rng.gauss(63_000, 300) for _ in range(600)] + [rng.gauss(85_000, 300) for _ in range(400)]
    m = find_modes(two)
    assert m is not None
    assert 62_000 < m["low_center_ns"] < 64_000 and 84_000 < m["high_center_ns"] < 86_000
    one = [rng.gauss(63_000, 300) for _ in range(1000)]
    assert find_modes(one) is None


def test_miss_bursts_and_stalls():
    b = miss_bursts([0, 1, 1, 1, 0, 0, 1, 0])
    assert b["bursts"] == 2 and b["longest"] == 3
    assert miss_bursts([1, 1])["expected_if_independent"] is None  # no inf in JSON
    st = stall_episodes([0, 9_000_000, 12_000_000, 0, 0, 7_000_000], 1_000_000)
    assert st["episodes"] == 2 and st["peak_ns"] == 12_000_000


# --------------------------------------------------------------- analysis ---

def test_synthetic_run_is_flagged_not_qnx_and_never_claims_cause():
    run = parse_text(make_run_text("s", n=500, force_miss_every=50))
    f = analyze_run(run)
    k = kinds(f)
    assert k["not-qnx"] == "data-quality"
    assert k["misses"] == "fact"
    assert k["few-samples"] == "data-quality"
    # every hypothesis is phrased as one
    for x in f:
        if x.kind == "hypothesis":
            assert "consistent" in x.detail.lower() or "usually" in x.detail.lower() or "likely" in x.title.lower()


def test_synthetic_generator_refuses_qnx_labels():
    with pytest.raises(ValueError):
        make_run_text("x", os_name="QNX", environment="vm")


def test_scaling_hypothesis_on_workload_change():
    b = parse_text(make_run_text("b", exec_mean_ns=100_000, exec_sd_ns=1000, seed=1))
    ctext = make_run_text("c", exec_mean_ns=300_000, exec_sd_ns=1000, seed=2).replace(
        '"workload_param": 1000', '"workload_param": 3000')
    c = parse_text(ctext)
    res = compare_runs(b, c)
    f = analyze_comparison(b, c, res)
    hs = next(x for x in f if x.id == "hyp-scaling")
    assert hs.kind == "hypothesis" and "consistent" in hs.title
    assert abs(hs.evidence["exec_p50_ratio"] - 3.0) < 0.1


@needs_genuine
def test_genuine_regression_explained_with_facts_and_hypothesis():
    b, c = load_file(GENUINE_B), load_file(GENUINE_C)
    ev = evaluate(b, c, base_integrity=verify(b, load_sidecar(GENUINE_B)),
                  cand_integrity=verify(c, load_sidecar(GENUINE_C)))
    assert ev["verdict"] == "REGRESSION" and ev["gate"]["exit_code"] == 1
    assert ev["gate"]["evidence"] == "genuine QNX"
    s = ev["intelligence"]["summary"]
    assert "exec p50 +192.6%" in s and "80.24% to 87.70%" in s
    assert "Hypothesis" in s and "VM" in s
    ids = {f["id"] for f in ev["intelligence"]["findings"]}
    assert {"config-diff", "hyp-scaling", "delta-misses", "rec-aa"} <= ids


@needs_genuine
def test_genuine_run_findings():
    run = load_file(GENUINE_B)
    f = {x.id: x for x in analyze_run(run, verify(run, load_sidecar(GENUINE_B)))}
    assert f["vm"].kind == "data-quality"
    assert f["miss-cause-latency"].evidence["latency_share_on_misses"] > 0.9
    assert f["stalls"].evidence["episodes"] > 0


# ------------------------------------------------------------- provenance ---

@needs_genuine
def test_provenance_verified_and_tamper_detected(tmp_path):
    run = load_file(GENUINE_B)
    iv = verify(run, load_sidecar(GENUINE_B))
    st = {c["check"]: c["status"] for c in iv["checks"]}
    assert iv["genuine_qnx"] and st["telemetry hash"] == "pass" and st["agent exit"] == "pass"
    assert iv["status"] != "failed"

    # tamper: change one sample value, keep the sidecar -> hash check must fail
    dst = tmp_path / GENUINE_B.name
    lines = GENUINE_B.read_text(encoding="utf-8").splitlines(keepends=True)
    rec = json.loads(lines[1])
    rec["exec_ns"] += 1
    lines[1] = json.dumps(rec, separators=(",", ":")) + "\n"
    dst.write_text("".join(lines), encoding="utf-8", newline="")
    shutil.copy(GENUINE_B.with_name(GENUINE_B.name.replace(".jsonl", ".provenance.txt")),
                dst.with_name(dst.name.replace(".jsonl", ".provenance.txt")))
    bad = verify(load_file(dst), load_sidecar(dst))
    assert bad["status"] == "failed"
    assert {c["check"]: c["status"] for c in bad["checks"]}["telemetry hash"] == "fail"
    assert main(["verify", str(dst)]) == 1
    assert main(["verify", str(GENUINE_B)]) == 0


def test_binary_identity_check():
    run = parse_text(make_run_text("s"))
    prov = parse_provenance("﻿jsonl_sha256=x\nagent_exit=0\ntarget_binary_sha256=AA\nlocal_binary_sha256=aa\n")
    assert {c["check"]: c["status"] for c in verify(run, prov)["checks"]}["binary identity"] == "pass"
    prov["target_binary_sha256"] = "bb"
    assert {c["check"]: c["status"] for c in verify(run, prov)["checks"]}["binary identity"] == "fail"


def test_synthetic_source_never_genuine():
    iv = verify(parse_text(make_run_text("s")), None)
    assert iv["source"] == "synthetic" and not iv["genuine_qnx"] and iv["status"] == "failed"


# ----------------------------------------------------------- report / gate ---

def test_report_and_junit_on_regression():
    b = parse_text(make_run_text("b", exec_mean_ns=200_000))
    c = parse_text(make_run_text("c", exec_mean_ns=300_000, seed=2))
    ev = evaluate(b, c)
    md = compare_markdown(b, c, ev)
    assert "NOT QNX EVIDENCE" in md and "REGRESSION" in md and "chronos gate b c" in md
    assert "Hypotheses" in md or "Measured facts" in md
    xml = junit_xml(ev)
    assert 'failures="' in xml and "<failure" in xml


def test_cli_gate_exit_codes_and_outputs(tmp_path, capsys):
    b, same, worse, short = (tmp_path / n for n in ("b.jsonl", "same.jsonl", "worse.jsonl", "short.jsonl"))
    b.write_text(make_run_text("b", seed=1))
    same.write_text(make_run_text("same", seed=2))
    worse.write_text(make_run_text("worse", exec_mean_ns=300_000, seed=3))
    short.write_text(make_run_text("short", n=10, seed=4))
    db = str(tmp_path / "g.db")
    main(["--db", db, "ingest", str(b)])
    assert main(["--db", db, "gate", str(b), str(same), "--record"]) == 0
    rep, junit = tmp_path / "r.md", tmp_path / "j.xml"
    assert main(["--db", db, "gate", str(b), str(worse), "--record", "--report", str(rep), "--junit", str(junit)]) == 1
    assert main(["gate", str(b), str(short)]) == 3
    assert rep.read_text(encoding="utf-8").startswith("# ChronosRT regression report: REGRESSION")
    assert "<failure" in junit.read_text(encoding="utf-8")
    gates = RunStore(db).list_gates()
    assert [g["verdict"] for g in gates] == ["REGRESSION", "NO_CHANGE"]
    out = capsys.readouterr().out
    assert "GATE      FAIL (REGRESSION) exit=1" in out
    assert main(["explain", str(b), str(worse)]) == 0
    assert main(["report", str(b), "-o", str(tmp_path / "run.md")]) == 0


# ------------------------------------------------------------- API / demo ---

def test_cli_and_api_verdicts_agree(tmp_path):
    db = str(tmp_path / "a.db")
    files = {}
    for name, mean in (("b", 200_000), ("c", 260_000)):
        files[name] = tmp_path / f"{name}.jsonl"
        files[name].write_text(make_run_text(name, exec_mean_ns=mean, seed=len(name) + int(mean / 1000)))
    main(["--db", db, "ingest", str(files["b"]), str(files["c"])])
    cli_rc = main(["--db", db, "gate", "b", "c"])
    with TestClient(create_app(db)) as client:
        api = client.get("/api/compare", params={"baseline": "b", "candidate": "c"}).json()
        posted = client.post("/api/gates", json={"baseline": "b", "candidate": "c"})
        assert posted.status_code == 201
        assert client.get(f"/api/gates/{posted.json()['id']}").json()["result"]["verdict"] == api["verdict"]
        md = client.get("/api/compare/report.md", params={"baseline": "b", "candidate": "c"})
        assert md.status_code == 200 and "attachment" in md.headers["content-disposition"]
        ins = client.get("/api/runs/b/insights").json()
        assert ins["integrity"]["source"] == "synthetic" and ins["findings"]
        assert client.get("/api/runs/b/report.md").status_code == 200
        assert client.get("/api/gates/999").status_code == 404
        # cached evaluations are identical and are dropped when a run goes away
        again = client.get("/api/compare", params={"baseline": "b", "candidate": "c"}).json()
        assert again == api
        assert client.delete("/api/runs/c").status_code == 204
        assert client.get("/api/compare", params={"baseline": "b", "candidate": "c"}).status_code == 404
    assert api["gate"]["exit_code"] == cli_rc
    assert api["intelligence"]["summary"]


def test_demo_seed_and_overview(tmp_path):
    runs = tmp_path / "runs"
    runs.mkdir()
    if GENUINE_B.exists():
        for f in (GENUINE_B, GENUINE_C):
            shutil.copy(f, runs / f.name)
            sc = f.with_name(f.name.replace(".jsonl", ".provenance.txt"))
            shutil.copy(sc, runs / sc.name)
    db = str(tmp_path / "d.db")
    assert seed(db, str(runs)) == 0
    assert seed(db, str(runs)) == 0  # idempotent
    with TestClient(create_app(db)) as client:
        ov = client.get("/api/overview").json()
        assert ov["runs_synthetic"] == 3
        assert ov["gate_verdicts"]["INCONCLUSIVE"] == 1 and ov["gate_verdicts"]["NO_CHANGE"] == 1
        assert len(ov["trend"]) == ov["runs_total"]
        gates = client.get("/api/gates").json()
        assert all(not g["genuine"] for g in gates if g["source"] == "demo" and "synthetic" in g["baseline"])
        if GENUINE_B.exists():
            assert ov["runs_genuine"] == 2 and ov["gate_verdicts"]["REGRESSION"] == 1
            assert ov["latest_genuine_gate"]["genuine"] and "synthetic" not in ov["latest_genuine_gate"]["candidate"]
            assert ov["latest"]["source"] == "qnx-vm"
            assert any("QNX 8.0.0" in t for t in ov["targets"])
        else:
            assert ov["latest_genuine_gate"] is None
        runs_list = client.get("/api/runs").json()
        assert {"source", "integrity_status", "platform", "config", "agent_version"} <= set(runs_list[0])


# ------------------------------------------------- block bootstrap / A/A ---

def _bursty_text(run_id: str, seed: int, n: int = 3000) -> str:
    """Synthetic run whose misses come in long bursts (autocorrelated)."""
    rng = random.Random(seed)
    lines = [json.loads(x) for x in make_run_text(run_id, n=n, seed=seed).splitlines()]
    misses = 0
    k = 0
    while k < n:
        burst = rng.random() < 0.02
        length = rng.randint(20, 60) if burst else 1
        for j in range(k, min(n, k + length)):
            rec = lines[1 + j]
            if burst:
                rec["latency_ns"] += 2_000_000
                rec["wake_ns"] += 2_000_000
                rec["end_ns"] += 2_000_000
                rec["response_ns"] += 2_000_000
            rec["miss"] = 1 if rec["response_ns"] > 1_000_000 else 0
        k += length
    misses = sum(r["miss"] for r in lines[1:-1])
    lines[-1]["misses"] = misses
    return "\n".join(json.dumps(x) for x in lines) + "\n"


def test_block_bootstrap_widens_intervals_for_bursty_misses():
    from chronosrt.compare import CompareOptions

    b, c = parse_text(_bursty_text("b", 1)), parse_text(_bursty_text("c", 2))
    iid = compare_runs(b, c, CompareOptions(block_length=1))
    blk = compare_runs(b, c, CompareOptions())
    assert blk.block_length["baseline"] == 55  # ceil(sqrt(3000))
    assert (blk.miss_ci_high - blk.miss_ci_low) > 1.5 * (iid.miss_ci_high - iid.miss_ci_low)


def test_aa_calibration_raises_thresholds_and_suppresses_noise(tmp_path):
    from chronosrt.compare import calibrate_noise, effective_threshold_pct

    base = parse_text(make_run_text("b", seed=1, exec_sd_ns=20_000))
    repeat = parse_text(make_run_text("r", seed=2, exec_sd_ns=20_000, exec_mean_ns=230_000))  # +15% "noise"
    cand = parse_text(make_run_text("c", seed=3, exec_sd_ns=20_000, exec_mean_ns=240_000))   # +20%
    assert compare_runs(base, cand).verdict == "REGRESSION"
    opts = calibrate_noise(base, repeat)
    assert effective_threshold_pct(opts, "exec_ns", 50.0) > 25.0
    assert compare_runs(base, cand, opts).verdict != "REGRESSION"
    ev = evaluate(base, cand, aa=repeat)
    assert ev["noise"]["calibrated"] and "--aa r" in ev["gate"]["command"]
    assert any(f["id"] == "noise-floor" for f in ev["intelligence"]["findings"])
    assert "A/A noise floor" in compare_markdown(base, cand, ev)
    # CLI and API agree with calibration too
    files = {}
    for name, run_kw in (("b", dict(seed=1)), ("r", dict(seed=2, exec_mean_ns=230_000)),
                         ("c", dict(seed=3, exec_mean_ns=240_000))):
        files[name] = tmp_path / f"{name}.jsonl"
        files[name].write_text(make_run_text(name, exec_sd_ns=20_000, **run_kw))
    db = str(tmp_path / "aa.db")
    main(["--db", db, "ingest", *(str(f) for f in files.values())])
    rc = main(["--db", db, "gate", "b", "c", "--aa", "r"])
    with TestClient(create_app(db)) as client:
        api = client.get("/api/compare", params={"baseline": "b", "candidate": "c", "aa": "r"}).json()
    assert api["gate"]["exit_code"] == rc and api["noise"]["calibrated"]


def test_timeline_returns_recorded_samples_only(tmp_path):
    f = tmp_path / "t.jsonl"
    text = make_run_text("t", n=300, force_miss_every=37)
    f.write_text(text)
    db = str(tmp_path / "t.db")
    main(["--db", db, "ingest", str(f)])
    recorded = {r["seq"]: r for r in map(json.loads, text.splitlines()) if r["type"] == "sample"}
    with TestClient(create_app(db)) as client:
        tl = client.get("/api/runs/t/timeline", params={"start": 10, "count": 20}).json()
        assert tl["start"] == 10 and tl["count"] == 20 and tl["total"] == 300
        for x in tl["samples"]:
            r = recorded[x["seq"]]
            assert (x["release_ns"], x["wake_ns"], x["end_ns"], x["miss"]) == \
                (r["release_ns"], r["wake_ns"], r["end_ns"], r["miss"])
        assert sum(d["end"] - d["start"] for d in tl["density"]) == 300
        auto = client.get("/api/runs/t/timeline", params={"count": 20}).json()
        assert auto["start"] <= auto["worst_seq"] < auto["start"] + 20
        assert client.get("/api/runs/nope/timeline").status_code == 404
