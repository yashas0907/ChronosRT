"""Parse and validate ChronosRT telemetry v1 JSON Lines files.

The validation here mirrors schema/telemetry-v1.schema.json. It is strict on
purpose: a run that does not have exactly one header first and one footer last,
or whose footer counts disagree with the samples, is rejected rather than
silently "repaired".
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
ENVIRONMENTS = {"hw", "vm", "posix-sim", "synthetic-test", "unknown"}
ENGINES = {"pulse", "nanosleep"}
WORKLOADS = {"none", "cpu", "mem", "ipc"}

_HEADER_KEYS = ("schema_version", "agent_version", "run_id", "label", "created_utc", "platform", "config")
_PLATFORM_KEYS = ("os", "release", "machine", "cpu_count", "cycles_per_sec", "environment")
_CONFIG_KEYS = ("engine", "workload", "workload_param", "period_ns", "deadline_ns", "iterations", "warmup", "priority")
_SAMPLE_KEYS = ("seq", "release_ns", "wake_ns", "end_ns", "latency_ns", "exec_ns", "response_ns", "miss")
_FOOTER_KEYS = ("samples", "misses", "warmup_discarded", "duration_ns", "status")


class TelemetryError(ValueError):
    """Raised when a telemetry file is malformed."""


@dataclass
class Sample:
    seq: int
    release_ns: int
    wake_ns: int
    end_ns: int
    latency_ns: int
    exec_ns: int
    response_ns: int
    miss: int
    skipped: int = 0  # releases before this activation that never ran (pulse coalescing); agent >= 0.2.0


@dataclass
class Run:
    header: dict[str, Any]
    samples: list[Sample]
    footer: dict[str, Any]
    sha256: str = ""
    warnings: list[str] = field(default_factory=list)

    @property
    def run_id(self) -> str:
        return self.header["run_id"]

    @property
    def label(self) -> str:
        return self.header.get("label", "")

    @property
    def platform(self) -> dict[str, Any]:
        return self.header["platform"]

    @property
    def config(self) -> dict[str, Any]:
        return self.header["config"]

    @property
    def environment(self) -> str:
        return self.platform["environment"]

    @property
    def is_qnx(self) -> bool:
        return self.platform.get("os") == "QNX" and self.environment in {"hw", "vm"}


def _require(obj: dict[str, Any], keys: tuple[str, ...], where: str) -> None:
    missing = [k for k in keys if k not in obj]
    if missing:
        raise TelemetryError(f"{where}: missing field(s) {', '.join(missing)}")


def _require_int(obj: dict[str, Any], keys: tuple[str, ...], where: str) -> None:
    for k in keys:
        v = obj[k]
        if isinstance(v, bool) or not isinstance(v, int):
            raise TelemetryError(f"{where}: field '{k}' must be an integer")


def _validate_header(h: dict[str, Any]) -> None:
    _require(h, _HEADER_KEYS, "header")
    if h["schema_version"] != SCHEMA_VERSION:
        raise TelemetryError(f"header: unsupported schema_version {h['schema_version']!r}")
    if not isinstance(h["run_id"], str) or not h["run_id"]:
        raise TelemetryError("header: run_id must be a non-empty string")
    p, c = h["platform"], h["config"]
    if not isinstance(p, dict) or not isinstance(c, dict):
        raise TelemetryError("header: platform and config must be objects")
    _require(p, _PLATFORM_KEYS, "header.platform")
    _require_int(p, ("cpu_count", "cycles_per_sec"), "header.platform")
    if p["environment"] not in ENVIRONMENTS:
        raise TelemetryError(f"header.platform: unknown environment {p['environment']!r}")
    _require(c, _CONFIG_KEYS, "header.config")
    _require_int(c, ("workload_param", "period_ns", "deadline_ns", "iterations", "warmup", "priority"), "header.config")
    if c["engine"] not in ENGINES:
        raise TelemetryError(f"header.config: unknown engine {c['engine']!r}")
    if c["workload"] not in WORKLOADS:
        raise TelemetryError(f"header.config: unknown workload {c['workload']!r}")
    if c["period_ns"] <= 0 or c["deadline_ns"] <= 0:
        raise TelemetryError("header.config: period_ns and deadline_ns must be > 0")


def parse_lines(lines: list[str] | tuple[str, ...], *, raw: bytes | None = None) -> Run:
    header: dict[str, Any] | None = None
    footer: dict[str, Any] | None = None
    samples: list[Sample] = []
    for lineno, line in enumerate(lines, start=1):
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError as exc:
            raise TelemetryError(f"line {lineno}: invalid JSON ({exc.msg})") from exc
        if not isinstance(rec, dict) or "type" not in rec:
            raise TelemetryError(f"line {lineno}: record must be an object with a 'type'")
        kind = rec["type"]
        if footer is not None:
            raise TelemetryError(f"line {lineno}: data after footer")
        if kind == "header":
            if header is not None or samples:
                raise TelemetryError(f"line {lineno}: header must appear exactly once, first")
            _validate_header(rec)
            header = rec
        elif kind == "sample":
            if header is None:
                raise TelemetryError(f"line {lineno}: sample before header")
            _require(rec, _SAMPLE_KEYS, f"line {lineno}")
            _require_int(rec, _SAMPLE_KEYS, f"line {lineno}")
            if rec["miss"] not in (0, 1):
                raise TelemetryError(f"line {lineno}: miss must be 0 or 1")
            if rec["exec_ns"] < 0:
                raise TelemetryError(f"line {lineno}: exec_ns must be >= 0")
            skipped = rec.get("skipped", 0)
            if isinstance(skipped, bool) or not isinstance(skipped, int) or skipped < 0:
                raise TelemetryError(f"line {lineno}: skipped must be a non-negative integer")
            samples.append(Sample(**{k: rec[k] for k in _SAMPLE_KEYS}, skipped=skipped))
        elif kind == "footer":
            if header is None:
                raise TelemetryError(f"line {lineno}: footer before header")
            _require(rec, _FOOTER_KEYS, "footer")
            footer = rec
        else:
            raise TelemetryError(f"line {lineno}: unknown record type {kind!r}")

    if header is None:
        raise TelemetryError("no header record")
    if footer is None:
        raise TelemetryError("no footer record (truncated file?)")
    if footer["samples"] != len(samples):
        raise TelemetryError(f"footer says {footer['samples']} samples, file has {len(samples)}")
    skipped_total = sum(s.skipped for s in samples)
    if "skipped_releases" in footer and footer["skipped_releases"] != skipped_total:
        raise TelemetryError(f"footer says {footer['skipped_releases']} skipped releases, samples have {skipped_total}")
    misses = sum(s.miss for s in samples)
    if footer["misses"] != misses:
        raise TelemetryError(f"footer says {footer['misses']} misses, samples have {misses}")
    seqs = [s.seq for s in samples]
    if seqs != list(range(len(samples))):
        raise TelemetryError("sample seq values must be 0..n-1 in order")

    run = Run(header=header, samples=samples, footer=footer)
    if raw is not None:
        run.sha256 = hashlib.sha256(raw).hexdigest()
    if footer["status"] != "ok":
        run.warnings.append(f"agent reported status={footer['status']}: {footer.get('error', '')}")
    if header["config"].get("priority", 0) > 0 and not header["config"].get("priority_applied", False):
        run.warnings.append("requested SCHED_FIFO priority was not applied")
    if run.environment not in {"hw", "vm"} or run.platform.get("os") != "QNX":
        run.warnings.append(f"NOT QNX target data (os={run.platform.get('os')}, environment={run.environment})")
    if skipped_total:
        run.warnings.append(
            f"{skipped_total} release(s) had no activation of their own (timer pulses coalesced); "
            "counted as deadline misses in the effective miss rate"
        )
    if "skipped_releases" not in footer and header["config"].get("engine") == "pulse":
        run.warnings.append("pre-0.2.0 agent: pulse coalescing not detected; latency may accumulate artificially")
    elif str(header.get("agent_version", "")).startswith("0.2.") and header["config"].get("engine") == "pulse":
        run.warnings.append(
            "agent 0.2.x pulse engine: release attribution is unreliable when timer pulses queue "
            "(can produce negative latency); fixed in agent 0.3.0"
        )
    if run.environment == "vm":
        run.warnings.append("VM measurement: timing is not representative of real-time hardware")
    return run


def parse_text(text: str) -> Run:
    return parse_lines(text.splitlines(), raw=text.encode("utf-8"))


def load_file(path: str | Path) -> Run:
    raw = Path(path).read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise TelemetryError(f"{path}: not UTF-8") from exc
    run = parse_lines(text.splitlines(), raw=raw)
    return run
