"""Seed a database for the dashboard demo.

* Every *.jsonl in runs/ (genuine QNX target output) is ingested with its
  .provenance.txt sidecar verified.
* Optionally, a few SYNTHETIC scenarios are added to show gate outcomes that the
  genuine evidence does not cover (e.g. INCONCLUSIVE). They are labelled
  os=SYNTHETIC / environment=synthetic-test and can never pass as QNX data.
* Gate evaluations are recorded for a fixed list of label pairs, newest run per
  label, using the same evaluate() as the CLI gate and the API.

Idempotent: runs already present are skipped and demo gate history is rebuilt.
"""

from __future__ import annotations

from pathlib import Path

from .db import DuplicateRunError, RunStore
from .ingest import TelemetryError, load_file, parse_text
from .provenance import load_sidecar, verify
from .report import evaluate
from .synthetic import make_run_text

REPO_RUNS = Path(__file__).resolve().parents[4] / "runs"

# (baseline label, candidate label, A/A repeat label or None): newest run per label is used.
GENUINE_GATES = [
    ("baseline-v3", "candidate-v3", None),
    ("baseline-v4", "baseline-v4-repeat", None),  # A/A: shows raw run-to-run noise in the VM
    ("baseline-v4", "candidate-v4", "baseline-v4-repeat"),  # gate with an A/A-calibrated noise floor
]
SYNTHETIC_GATES = [
    ("demo-aa-a", "demo-aa-b", None),
    ("demo-aa-a", "demo-short", None),
]


def _synthetic_runs() -> list[str]:
    return [
        make_run_text("synthetic-demo-aa-a", n=2000, seed=11, label="demo-aa-a"),
        make_run_text("synthetic-demo-aa-b", n=2000, seed=12, label="demo-aa-b"),
        make_run_text("synthetic-demo-short", n=20, seed=13, label="demo-short"),
    ]


def seed(db: str, runs_dir: str | None = None, *, synthetic: bool = True) -> int:
    store = RunStore(db)
    folder = Path(runs_dir) if runs_dir else REPO_RUNS
    added = skipped = 0
    for f in sorted(folder.glob("*.jsonl")):
        try:
            run = load_file(f)
            store.add_run(run, verify(run, load_sidecar(f)))
            added += 1
        except DuplicateRunError:
            skipped += 1
        except TelemetryError as exc:
            print(f"FAIL     {f.name}: {exc}")
    if synthetic:
        for text in _synthetic_runs():
            run = parse_text(text)
            try:
                store.add_run(run, verify(run, None))
                added += 1
            except DuplicateRunError:
                skipped += 1
    print(f"runs: {added} added, {skipped} already present ({folder})")

    store.clear_gates("demo")
    latest: dict[str, str] = {}
    for meta in reversed(store.list_runs()):  # oldest first, so newer runs win
        latest[meta["label"]] = meta["run_id"]
    pairs = GENUINE_GATES + (SYNTHETIC_GATES if synthetic else [])
    for bl, cl, al in pairs:
        if bl not in latest or cl not in latest or (al and al not in latest):
            continue
        b, c = store.load_run(latest[bl]), store.load_run(latest[cl])
        a = store.load_run(latest[al]) if al else None
        assert b is not None and c is not None
        ev = evaluate(b, c, base_integrity=store.get_integrity(b.run_id), cand_integrity=store.get_integrity(c.run_id),
                      aa=a)
        store.add_gate(b.run_id, c.run_id, ev["verdict"], ev["gate"]["exit_code"], "demo",
                       ev["intelligence"]["summary"], ev)
        cal = " (A/A-calibrated)" if a else ""
        print(f"gate: {bl} -> {cl}{cal}: {ev['gate']['outcome']} ({ev['verdict']}, "
              f"exit {ev['gate']['exit_code']}, {ev['gate']['evidence']})")
    store.close()
    return 0
