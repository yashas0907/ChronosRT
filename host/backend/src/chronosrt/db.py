"""SQLite storage for runs. Only the Python standard library is used."""

from __future__ import annotations

import functools
import json
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .ingest import Run, Sample
from .stats import summarize

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id        TEXT NOT NULL UNIQUE,
    label         TEXT NOT NULL DEFAULT '',
    environment   TEXT NOT NULL,
    os            TEXT NOT NULL,
    created_utc   TEXT NOT NULL,
    ingested_utc  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    sha256        TEXT NOT NULL,
    header_json   TEXT NOT NULL,
    footer_json   TEXT NOT NULL,
    summary_json  TEXT NOT NULL,
    integrity_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS gates (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    created_utc   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    baseline      TEXT NOT NULL,
    candidate     TEXT NOT NULL,
    verdict       TEXT NOT NULL,
    exit_code     INTEGER NOT NULL,
    source        TEXT NOT NULL,
    summary       TEXT NOT NULL,
    result_json   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS samples (
    run_pk       INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    seq          INTEGER NOT NULL,
    release_ns   INTEGER NOT NULL,
    wake_ns      INTEGER NOT NULL,
    end_ns       INTEGER NOT NULL,
    latency_ns   INTEGER NOT NULL,
    exec_ns      INTEGER NOT NULL,
    response_ns  INTEGER NOT NULL,
    miss         INTEGER NOT NULL,
    skipped      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (run_pk, seq)
);
"""


class DuplicateRunError(Exception):
    pass


def _locked(method):
    """Serialise access: API requests run in a thread pool and share one SQLite connection."""
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return wrapper


class RunStore:
    def __init__(self, path: str | Path):
        self.path = str(path)
        self._lock = threading.RLock()
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._conn.executescript(SCHEMA)
        cols = {r[1] for r in self._conn.execute("PRAGMA table_info(samples)")}
        if "skipped" not in cols:  # databases created before agent 0.2.0 support
            self._conn.execute("ALTER TABLE samples ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0")
            self._conn.commit()
        rcols = {r[1] for r in self._conn.execute("PRAGMA table_info(runs)")}
        if "integrity_json" not in rcols:  # databases created before provenance verification
            self._conn.execute("ALTER TABLE runs ADD COLUMN integrity_json TEXT NOT NULL DEFAULT '{}'")
            self._conn.commit()

    def close(self) -> None:
        self._conn.close()

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        try:
            yield self._conn
            self._conn.commit()
        except Exception:
            self._conn.rollback()
            raise

    @_locked
    def add_run(self, run: Run, integrity: dict[str, Any] | None = None) -> dict[str, Any]:
        summary = summarize(run)
        if integrity is None:
            from .provenance import verify
            integrity = verify(run, None)
        with self._tx() as c:
            existing = c.execute("SELECT id, sha256 FROM runs WHERE run_id = ?", (run.run_id,)).fetchone()
            if existing:
                raise DuplicateRunError(f"run_id {run.run_id!r} already ingested")
            cur = c.execute(
                "INSERT INTO runs (run_id, label, environment, os, created_utc, sha256, header_json, footer_json, summary_json,"
                " integrity_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (run.run_id, run.label, run.environment, run.platform.get("os", ""), run.header.get("created_utc", ""),
                 run.sha256, json.dumps(run.header), json.dumps(run.footer), json.dumps(summary), json.dumps(integrity)),
            )
            pk = cur.lastrowid
            c.executemany(
                "INSERT INTO samples (run_pk, seq, release_ns, wake_ns, end_ns, latency_ns, exec_ns, response_ns, miss, skipped)"
                " VALUES (?,?,?,?,?,?,?,?,?,?)",
                [(pk, s.seq, s.release_ns, s.wake_ns, s.end_ns, s.latency_ns, s.exec_ns, s.response_ns, s.miss, s.skipped)
                 for s in run.samples],
            )
        return self.get_run_meta(run.run_id)  # type: ignore[return-value]

    @_locked
    def list_runs(self) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            "SELECT run_id, label, environment, os, created_utc, ingested_utc, summary_json, header_json, integrity_json"
            " FROM runs ORDER BY created_utc DESC, id DESC"
        ).fetchall()
        return [self._meta(r) for r in rows]

    @_locked
    def get_run_meta(self, run_id: str) -> dict[str, Any] | None:
        r = self._conn.execute(
            "SELECT run_id, label, environment, os, created_utc, ingested_utc, summary_json, header_json, footer_json, sha256,"
            " integrity_json"
            " FROM runs WHERE run_id = ?", (run_id,)
        ).fetchone()
        if r is None:
            return None
        meta = self._meta(r)
        meta["header"] = json.loads(r["header_json"])
        meta["footer"] = json.loads(r["footer_json"])
        meta["sha256"] = r["sha256"]
        meta["integrity"] = json.loads(r["integrity_json"] or "{}")
        return meta

    @staticmethod
    def _meta(r: sqlite3.Row) -> dict[str, Any]:
        header = json.loads(r["header_json"])
        integ = json.loads(r["integrity_json"] or "{}")
        return {
            "agent_version": header.get("agent_version"),
            "platform": header.get("platform", {}),
            "config": header.get("config", {}),
            "build": header.get("build", {}),
            "source": integ.get("source", "unknown"),
            "integrity_status": integ.get("status", "unknown"),
            "run_id": r["run_id"],
            "label": r["label"],
            "environment": r["environment"],
            "os": r["os"],
            "created_utc": r["created_utc"],
            "ingested_utc": r["ingested_utc"],
            "summary": json.loads(r["summary_json"]),
        }

    @_locked
    def get_integrity(self, run_id: str) -> dict[str, Any] | None:
        r = self._conn.execute("SELECT integrity_json FROM runs WHERE run_id = ?", (run_id,)).fetchone()
        return json.loads(r[0] or "{}") if r else None

    # ---- CI gate history ------------------------------------------------------
    @_locked
    def add_gate(self, baseline: str, candidate: str, verdict: str, exit_code: int, source: str,
                 summary: str, result: dict[str, Any]) -> dict[str, Any]:
        with self._tx() as c:
            cur = c.execute(
                "INSERT INTO gates (baseline, candidate, verdict, exit_code, source, summary, result_json)"
                " VALUES (?,?,?,?,?,?,?)",
                (baseline, candidate, verdict, exit_code, source, summary, json.dumps(result)))
            gid = cur.lastrowid
        return self.list_gates(gate_id=gid)[0]

    @_locked
    def clear_gates(self, source: str) -> None:
        with self._tx() as c:
            c.execute("DELETE FROM gates WHERE source = ?", (source,))

    @_locked
    def get_gate(self, gate_id: int) -> dict[str, Any] | None:
        r = self._conn.execute("SELECT result_json FROM gates WHERE id = ?", (gate_id,)).fetchone()
        if r is None:
            return None
        return {**self.list_gates(gate_id=gate_id)[0], "result": json.loads(r[0])}

    @_locked
    def list_gates(self, gate_id: int | None = None) -> list[dict[str, Any]]:
        q = "SELECT id, created_utc, baseline, candidate, verdict, exit_code, source, summary FROM gates"
        rows = (self._conn.execute(q + " WHERE id = ?", (gate_id,)) if gate_id is not None
                else self._conn.execute(q + " ORDER BY id DESC")).fetchall()
        return [dict(x) for x in rows]

    @_locked
    def load_run(self, run_id: str) -> Run | None:
        r = self._conn.execute(
            "SELECT id, header_json, footer_json, sha256 FROM runs WHERE run_id = ?", (run_id,)
        ).fetchone()
        if r is None:
            return None
        rows = self._conn.execute(
            "SELECT seq, release_ns, wake_ns, end_ns, latency_ns, exec_ns, response_ns, miss, skipped"
            " FROM samples WHERE run_pk = ? ORDER BY seq", (r["id"],)
        ).fetchall()
        run = Run(header=json.loads(r["header_json"]), footer=json.loads(r["footer_json"]),
                  samples=[Sample(**dict(x)) for x in rows], sha256=r["sha256"])
        run.warnings = json.loads(self._conn.execute(
            "SELECT summary_json FROM runs WHERE id = ?", (r["id"],)).fetchone()[0]).get("warnings", [])
        return run

    @_locked
    def delete_run(self, run_id: str) -> bool:
        with self._tx() as c:
            cur = c.execute("DELETE FROM runs WHERE run_id = ?", (run_id,))
            return cur.rowcount > 0
