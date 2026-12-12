"""FastAPI service: ingest runs, query statistics, compare runs.

The service is strictly offline/post-run: it never talks to the QNX target and
is never part of the measurement path.
"""

from __future__ import annotations

import copy
import os
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

from . import __version__
from .compare import CompareOptions
from .db import DuplicateRunError, RunStore
from .ingest import TelemetryError, parse_text
from .report import compare_markdown, evaluate, explain_run, run_markdown
from .stats import METRICS

GENUINE = ("qnx-vm", "qnx-hw")  # provenance sources that count as QNX target evidence

class GateRequest(BaseModel):
    baseline: str
    candidate: str
    aa: str | None = None
    percentile: float = Field(99.0, gt=0, lt=100)
    threshold_pct: float = Field(10.0, ge=0)
    miss_rate_tolerance: float = Field(0.0, ge=0, le=1)


DEFAULT_DB = os.environ.get("CHRONOS_DB", str(Path("data") / "chronosrt.db"))
MAX_UPLOAD_BYTES = 64 * 1024 * 1024


def create_app(db_path: str | None = None) -> FastAPI:
    store = RunStore(db_path or DEFAULT_DB)
    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        store.close()

    app = FastAPI(title="ChronosRT", version=__version__, lifespan=lifespan)
    app.state.store = store
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["*"],
    )

    def _load(run_id: str):
        run = store.load_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"run {run_id!r} not found")
        return run

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {"status": "ok", "version": __version__}

    @app.post("/api/runs", status_code=201)
    async def ingest(request: Request) -> dict[str, Any]:
        body = await request.body()
        if len(body) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="telemetry file too large")
        try:
            text = body.decode("utf-8")
            run = parse_text(text)
        except UnicodeDecodeError:
            raise HTTPException(status_code=400, detail="body must be UTF-8 JSON Lines")
        except TelemetryError as exc:
            raise HTTPException(status_code=400, detail=f"invalid telemetry: {exc}")
        try:
            meta = store.add_run(run)
            _eval_cache.clear()
            return meta
        except DuplicateRunError as exc:
            raise HTTPException(status_code=409, detail=str(exc))

    @app.get("/api/runs")
    def list_runs() -> list[dict[str, Any]]:
        return store.list_runs()

    @app.get("/api/runs/{run_id}")
    def get_run(run_id: str) -> dict[str, Any]:
        meta = store.get_run_meta(run_id)
        if meta is None:
            raise HTTPException(status_code=404, detail=f"run {run_id!r} not found")
        return meta

    @app.delete("/api/runs/{run_id}", status_code=204)
    def delete_run(run_id: str) -> None:
        if not store.delete_run(run_id):
            raise HTTPException(status_code=404, detail=f"run {run_id!r} not found")
        _eval_cache.clear()

    @app.get("/api/runs/{run_id}/samples")
    def get_samples(run_id: str, max_points: int = Query(2000, ge=10, le=100000)) -> dict[str, Any]:
        """Downsampled series for plotting. Every deadline miss is always kept."""
        run = _load(run_id)
        n = len(run.samples)
        stride = max(1, -(-n // max_points))
        picked = [s for i, s in enumerate(run.samples) if i % stride == 0 or s.miss]
        return {
            "run_id": run_id,
            "total": n,
            "stride": stride,
            "deadline_ns": run.config["deadline_ns"],
            "period_ns": run.config["period_ns"],
            "seq": [s.seq for s in picked],
            "latency_ns": [s.latency_ns for s in picked],
            "exec_ns": [s.exec_ns for s in picked],
            "response_ns": [s.response_ns for s in picked],
            "miss": [s.miss for s in picked],
        }

    @app.get("/api/runs/{run_id}/timeline")
    def timeline(run_id: str, start: int | None = Query(None, ge=0), count: int = Query(48, ge=1, le=2000),
                 buckets: int = Query(240, ge=10, le=2000)) -> dict[str, Any]:
        """A contiguous window of recorded activations for the Train Graph.

        Every point returned is a recorded sample (release/wake/end as measured);
        nothing is interpolated. `density` aggregates the whole run into buckets
        (miss fraction and worst response per bucket) for the window scrubber.
        With no `start`, the window is centred on the worst response in the run.
        """
        run = _load(run_id)
        s = run.samples
        n = len(s)
        worst = max(range(n), key=lambda i: s[i].response_ns) if n else 0
        worst_start = max(0, min(worst - count // 2, max(n - count, 0)))
        begin = worst_start if start is None else min(start, max(n - 1, 0))
        window = s[begin:begin + count]
        nb = min(buckets, n) if n else 0
        density = []
        for b in range(nb):
            lo, hi = b * n // nb, (b + 1) * n // nb
            chunk = s[lo:hi] or s[lo:lo + 1]
            density.append({"start": lo, "end": hi, "miss_fraction": sum(x.miss for x in chunk) / len(chunk),
                            "max_response_ns": max(x.response_ns for x in chunk)})
        return {
            "run_id": run_id, "total": n, "start": begin, "count": len(window), "worst_seq": worst,
            "worst_start": worst_start, "period_ns": run.config["period_ns"], "deadline_ns": run.config["deadline_ns"],
            "samples": [{"seq": x.seq, "release_ns": x.release_ns, "wake_ns": x.wake_ns, "end_ns": x.end_ns,
                         "latency_ns": x.latency_ns, "exec_ns": x.exec_ns, "response_ns": x.response_ns,
                         "miss": x.miss} for x in window],
            "density": density,
        }

    @app.get("/api/runs/{run_id}/histogram")
    def histogram(run_id: str, metric: str = "response_ns", bins: int = Query(40, ge=2, le=500)) -> dict[str, Any]:
        if metric not in METRICS:
            raise HTTPException(status_code=400, detail=f"metric must be one of {', '.join(METRICS)}")
        run = _load(run_id)
        values = [getattr(s, metric) for s in run.samples]
        if not values:
            return {"metric": metric, "edges": [], "counts": []}
        lo, hi = min(values), max(values)
        width = (hi - lo) / bins if hi > lo else 1.0
        counts = [0] * bins
        for v in values:
            idx = min(int((v - lo) / width), bins - 1) if hi > lo else 0
            counts[idx] += 1
        edges = [lo + width * i for i in range(bins + 1)]
        return {"metric": metric, "edges": edges, "counts": counts, "deadline_ns": run.config["deadline_ns"]}

    # Evaluations are deterministic (fixed bootstrap seed) and runs are immutable once
    # ingested, so a result can be reused until a run is added or deleted.
    _eval_cache: OrderedDict[tuple[Any, ...], tuple[Any, Any, dict[str, Any]]] = OrderedDict()

    def _evaluate(baseline: str, candidate: str, percentile: float, threshold_pct: float,
                  miss_rate_tolerance: float, aa: str | None = None) -> tuple[Any, Any, dict[str, Any]]:
        key = (baseline, candidate, aa, percentile, threshold_pct, miss_rate_tolerance)
        if key in _eval_cache:
            _eval_cache.move_to_end(key)
            b, c, ev = _eval_cache[key]
            return b, c, copy.deepcopy(ev)
        b, c = _load(baseline), _load(candidate)
        a = _load(aa) if aa else None
        opts = CompareOptions(percentile=percentile, threshold_pct=threshold_pct, miss_rate_tolerance=miss_rate_tolerance)
        ev = evaluate(b, c, opts, base_integrity=store.get_integrity(baseline),
                      cand_integrity=store.get_integrity(candidate), aa=a)
        _eval_cache[key] = (b, c, copy.deepcopy(ev))
        while len(_eval_cache) > 32:
            _eval_cache.popitem(last=False)
        return b, c, ev

    @app.get("/api/compare")
    def compare(
        baseline: str,
        candidate: str,
        percentile: float = Query(99.0, gt=0, lt=100),
        threshold_pct: float = Query(10.0, ge=0),
        miss_rate_tolerance: float = Query(0.0, ge=0, le=1),
        aa: str | None = None,
    ) -> JSONResponse:
        return JSONResponse(_evaluate(baseline, candidate, percentile, threshold_pct, miss_rate_tolerance, aa)[2])

    @app.get("/api/compare/report.md", response_class=PlainTextResponse)
    def compare_report(
        baseline: str,
        candidate: str,
        percentile: float = Query(99.0, gt=0, lt=100),
        threshold_pct: float = Query(10.0, ge=0),
        miss_rate_tolerance: float = Query(0.0, ge=0, le=1),
        aa: str | None = None,
    ) -> PlainTextResponse:
        b, c, ev = _evaluate(baseline, candidate, percentile, threshold_pct, miss_rate_tolerance, aa)
        name = f"chronosrt-{b.run_id}-vs-{c.run_id}.md"
        return PlainTextResponse(compare_markdown(b, c, ev), media_type="text/markdown; charset=utf-8",
                                 headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/runs/{run_id}/insights")
    def run_insights(run_id: str) -> dict[str, Any]:
        return explain_run(_load(run_id), store.get_integrity(run_id))

    @app.get("/api/runs/{run_id}/report.md", response_class=PlainTextResponse)
    def run_report(run_id: str) -> PlainTextResponse:
        run = _load(run_id)
        return PlainTextResponse(run_markdown(run, explain_run(run, store.get_integrity(run_id))),
                                 media_type="text/markdown; charset=utf-8",
                                 headers={"Content-Disposition": f'attachment; filename="chronosrt-{run_id}.md"'})

    def _annotate(gates: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Mark each gate genuine only when both of its runs are QNX target evidence."""
        src = {r["run_id"]: r["source"] for r in store.list_runs()}
        return [{**g, "genuine": src.get(g["baseline"]) in GENUINE and src.get(g["candidate"]) in GENUINE}
                for g in gates]

    @app.get("/api/gates")
    def list_gates() -> list[dict[str, Any]]:
        return _annotate(store.list_gates())

    @app.get("/api/gates/{gate_id}")
    def get_gate(gate_id: int) -> dict[str, Any]:
        g = store.get_gate(gate_id)
        if g is None:
            raise HTTPException(status_code=404, detail=f"gate {gate_id} not found")
        return {**_annotate([g])[0], "result": g["result"]}

    @app.post("/api/gates", status_code=201)
    def run_gate(req: GateRequest) -> dict[str, Any]:
        _b, _c, ev = _evaluate(req.baseline, req.candidate, req.percentile, req.threshold_pct, req.miss_rate_tolerance,
                               req.aa)
        g = store.add_gate(req.baseline, req.candidate, ev["verdict"], ev["gate"]["exit_code"], "dashboard",
                           ev["intelligence"]["summary"], ev)
        return {**_annotate([g])[0], "result": ev}

    @app.get("/api/overview")
    def overview() -> dict[str, Any]:
        runs = store.list_runs()
        gates = _annotate(store.list_gates())
        genuine = [r for r in runs if r["source"] in GENUINE]
        chrono = sorted(runs, key=lambda r: r["created_utc"])
        trend = [{
            "run_id": r["run_id"], "label": r["label"], "created_utc": r["created_utc"], "source": r["source"],
            "miss_rate": r["summary"].get("effective_miss_rate", r["summary"]["miss_rate"]),
            "exec_p50": r["summary"]["exec_ns"]["p50"], "exec_p99": r["summary"]["exec_ns"]["p99"],
            "latency_p99": r["summary"]["latency_ns"]["p99"], "agent_version": r["agent_version"],
        } for r in chrono]
        latest = genuine[0] if genuine else (runs[0] if runs else None)
        targets = sorted({f"{r['platform'].get('os')} {r['platform'].get('release')} {r['platform'].get('machine')}"
                          f" · {r['environment']}" for r in genuine})
        activity = sorted(
            [{"kind": "run", "at": r["ingested_utc"], "title": r["label"] or r["run_id"], "ref": r["run_id"],
              "status": r["integrity_status"], "source": r["source"]} for r in runs]
            + [{"kind": "gate", "at": g["created_utc"], "title": f"{g['baseline']} → {g['candidate']}",
                "ref": str(g["id"]), "status": g["verdict"], "source": g["source"]} for g in gates],
            key=lambda a: a["at"], reverse=True)[:12]
        return {
            "runs_total": len(runs),
            "runs_genuine": len(genuine),
            "runs_synthetic": len(runs) - len(genuine),
            "gates_total": len(gates),
            "gate_verdicts": {v: sum(1 for g in gates if g["verdict"] == v)
                              for v in ("REGRESSION", "IMPROVEMENT", "NO_CHANGE", "INCONCLUSIVE")},
            "integrity": {s: sum(1 for r in runs if r["integrity_status"] == s)
                          for s in ("verified", "verified-with-warnings", "failed")},
            "latest": latest,
            "latest_gate": gates[0] if gates else None,
            "latest_genuine_gate": next((g for g in gates if g["genuine"]), None),
            "targets": targets,
            "agent_versions": sorted({r["agent_version"] for r in genuine if r["agent_version"]}),
            "trend": trend,
            "activity": activity,
        }


    return app
