import pytest
from fastapi.testclient import TestClient

from chronosrt.api import create_app
from synth import make_run_text


@pytest.fixture()
def client(tmp_path):
    app = create_app(str(tmp_path / "api.db"))
    with TestClient(app) as c:
        yield c


def _post(client, **kw):
    return client.post("/api/runs", content=make_run_text(**kw).encode(), headers={"content-type": "application/x-ndjson"})


def test_health(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_ingest_list_get(client):
    r = _post(client, run_id="a", n=200)
    assert r.status_code == 201, r.text
    assert r.json()["summary"]["samples"] == 200
    runs = client.get("/api/runs").json()
    assert [x["run_id"] for x in runs] == ["a"]
    meta = client.get("/api/runs/a").json()
    assert meta["header"]["platform"]["environment"] == "synthetic-test"
    assert len(meta["sha256"]) == 64


def test_duplicate_and_invalid(client):
    assert _post(client, run_id="a").status_code == 201
    assert _post(client, run_id="a").status_code == 409
    bad = client.post("/api/runs", content=b'{"type":"sample"}\n')
    assert bad.status_code == 400
    assert "invalid telemetry" in bad.json()["detail"]
    assert client.get("/api/runs/nope").status_code == 404


def test_samples_downsampling_keeps_misses(client):
    _post(client, run_id="m", n=1000, force_miss_every=97)
    d = client.get("/api/runs/m/samples", params={"max_points": 100}).json()
    assert d["total"] == 1000
    assert d["stride"] == 10
    assert sum(d["miss"]) == len(range(0, 1000, 97))
    assert len(d["seq"]) == len(d["response_ns"]) == len(d["miss"])


def test_histogram(client):
    _post(client, run_id="h", n=300)
    d = client.get("/api/runs/h/histogram", params={"metric": "exec_ns", "bins": 20}).json()
    assert sum(d["counts"]) == 300
    assert len(d["edges"]) == 21
    assert client.get("/api/runs/h/histogram", params={"metric": "nope"}).status_code == 400


def test_compare_endpoint(client):
    _post(client, run_id="b", seed=1)
    _post(client, run_id="c", seed=2, exec_mean_ns=300_000)
    d = client.get("/api/compare", params={"baseline": "b", "candidate": "c"}).json()
    assert d["verdict"] == "REGRESSION"
    assert {m["metric"] for m in d["metrics"]} == {"response_ns", "exec_ns", "latency_ns"}


def test_delete(client):
    _post(client, run_id="d")
    assert client.delete("/api/runs/d").status_code == 204
    assert client.get("/api/runs/d").status_code == 404
