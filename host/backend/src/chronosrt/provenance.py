"""Provenance and integrity verification for telemetry runs.

`scripts/qnx-vm.ps1 bench` writes `<name>.provenance.txt` next to every
`<name>.jsonl` fetched from a QNX target (key=value lines). This module checks
that evidence chain on the host:

  * the JSONL bytes still hash to the SHA256 recorded at capture time,
  * the agent exited cleanly,
  * the agent binary on the target is the binary that was built locally
    (SHA256 computed on the target with `openssl dgst` vs on the host),
  * the run really comes from QNX (os/environment), never synthetic data,
  * the build commit embedded in the telemetry header is known.

Every check returns pass / fail / warn / n/a with a human-readable detail, so
the dashboard and reports can show *why* a run is or is not trustworthy.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from .ingest import Run

PASS, FAIL, WARN, NA = "pass", "fail", "warn", "n/a"


def parse_provenance(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in text.lstrip("﻿").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip()
    return out


def sidecar_path(jsonl: Path) -> Path:
    return jsonl.with_name(jsonl.name[: -len(".jsonl")] + ".provenance.txt") if jsonl.name.endswith(".jsonl") \
        else jsonl.with_suffix(".provenance.txt")


def load_sidecar(jsonl: str | Path) -> dict[str, str] | None:
    p = sidecar_path(Path(jsonl))
    if not p.exists():
        return None
    return parse_provenance(p.read_text(encoding="utf-8", errors="replace"))


def classify_source(run: Run) -> str:
    """genuine-qnx-hw | genuine-qnx-vm | posix-sim | synthetic | unknown."""
    os_name = run.platform.get("os")
    env = run.environment
    if os_name == "QNX" and env == "hw":
        return "qnx-hw"
    if os_name == "QNX" and env == "vm":
        return "qnx-vm"
    if env == "posix-sim" or os_name == "POSIX-SIM":
        return "posix-sim"
    if env == "synthetic-test" or os_name == "SYNTHETIC":
        return "synthetic"
    return "unknown"


def verify(run: Run, prov: dict[str, str] | None) -> dict[str, Any]:
    checks: list[dict[str, str]] = []

    def add(name: str, status: str, detail: str) -> None:
        checks.append({"check": name, "status": status, "detail": detail})

    source = classify_source(run)
    if source in ("qnx-hw", "qnx-vm"):
        add("source", PASS if source == "qnx-hw" else WARN,
            f"QNX {run.platform.get('release', '?')} {run.platform.get('machine', '?')} "
            f"({'physical hardware' if source == 'qnx-hw' else 'virtual machine: relative comparison only'})")
    else:
        add("source", FAIL, f"not QNX target data (os={run.platform.get('os')}, environment={run.environment})")

    build = run.header.get("build") or {}
    commit = build.get("commit")
    if commit and commit != "unknown":
        add("build commit", WARN if commit.endswith("-dirty") else PASS,
            f"agent {run.header.get('agent_version')} built from {commit}"
            + (" (uncommitted changes)" if commit.endswith("-dirty") else ""))
    else:
        add("build commit", WARN, f"agent {run.header.get('agent_version')} predates embedded build commits (< 0.3.1)")

    if prov is None:
        add("provenance record", FAIL if source.startswith("qnx") else NA,
            "no .provenance.txt sidecar" + ("" if source.startswith("qnx") else " (not expected for non-target data)"))
    else:
        add("provenance record", PASS, f"captured from {prov.get('target_ip', '?')} at {prov.get('host_utc', '?')}")
        rec = prov.get("jsonl_sha256", "").lower()
        if not rec:
            add("telemetry hash", FAIL, "provenance has no jsonl_sha256")
        elif not run.sha256:
            add("telemetry hash", NA, "telemetry bytes unavailable for hashing")
        elif rec == run.sha256.lower():
            add("telemetry hash", PASS, f"SHA256 {rec[:16]}… matches capture-time hash")
        else:
            add("telemetry hash", FAIL, f"SHA256 mismatch: recorded {rec[:16]}…, file {run.sha256[:16]}…")
        exit_code = prov.get("agent_exit")
        add("agent exit", PASS if exit_code == "0" else FAIL, f"agent exit code {exit_code!r}")
        uname = prov.get("target_uname", "")
        if uname:
            add("target identity", PASS if uname.startswith("QNX ") else FAIL, uname)
        tb, lb = prov.get("target_binary_sha256", "").lower(), prov.get("local_binary_sha256", "").lower()
        if tb and lb:
            add("binary identity", PASS if tb == lb else FAIL,
                f"target binary SHA256 {'matches' if tb == lb else 'DIFFERS from'} the local build ({lb[:16]}…)")
        else:
            add("binary identity", WARN, "binary hashes not recorded (captured before binary verification existed)")

    statuses = [c["status"] for c in checks]
    if FAIL in statuses:
        overall = "failed"
    elif WARN in statuses:
        overall = "verified-with-warnings"
    else:
        overall = "verified"
    return {
        "source": source,
        "genuine_qnx": source in ("qnx-hw", "qnx-vm"),
        "status": overall,
        "checks": checks,
        "provenance": prov or {},
    }


def sha256_file(path: str | Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()
