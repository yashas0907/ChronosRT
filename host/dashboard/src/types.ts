export interface Describe {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  stdev: number | null;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  p99_9: number | null;
}

export interface Summary {
  run_id: string;
  label: string;
  environment: string;
  os: string;
  is_qnx: boolean;
  engine: string;
  workload: string;
  period_ns: number;
  deadline_ns: number;
  samples: number;
  misses: number;
  miss_rate: number;
  skipped_releases: number;
  releases_due: number;
  effective_miss_rate: number;
  max_consecutive_misses: number;
  status: string;
  warnings: string[];
  latency_ns: Describe;
  exec_ns: Describe;
  response_ns: Describe;
  period: {
    min_interval_ns: number | null;
    max_interval_ns: number | null;
    jitter_ns: number | null;
    interval_stdev_ns: number | null;
  };
}

/** Where the numbers came from. Only qnx-hw and qnx-vm are target evidence. */
export type Source = "qnx-hw" | "qnx-vm" | "posix-sim" | "synthetic" | "unknown";
export type IntegrityStatus = "verified" | "verified-with-warnings" | "failed";

export interface Platform {
  os?: string;
  release?: string;
  version?: string;
  machine?: string;
  hostname?: string;
  cpu_count?: number;
  cycles_per_sec?: number;
  environment?: string;
}

export interface RunConfig {
  engine?: string;
  workload?: string;
  workload_param?: number;
  period_ns?: number;
  deadline_ns?: number;
  iterations?: number;
  warmup?: number;
  priority?: number;
  priority_applied?: boolean;
}

export interface RunMeta {
  run_id: string;
  label: string;
  environment: string;
  os: string;
  created_utc: string;
  ingested_utc: string;
  agent_version: string | null;
  platform: Platform;
  config: RunConfig;
  build: { commit?: string; compiler?: string; target?: string } | null;
  source: Source;
  integrity_status: IntegrityStatus | null;
  summary: Summary;
}

export interface Check {
  check: string;
  status: "ok" | "warn" | "fail" | string;
  detail: string;
}

export interface Integrity {
  source: Source;
  genuine_qnx: boolean;
  status: IntegrityStatus;
  checks: Check[];
  provenance: Record<string, string> | null;
}

export type FindingKind = "fact" | "hypothesis" | "data-quality" | "recommendation";

export interface Finding {
  id: string;
  kind: FindingKind;
  severity: "info" | "warn" | "critical" | string;
  title: string;
  detail: string;
  evidence: Record<string, unknown>;
}

export interface RunInsights {
  run_id: string;
  integrity: Integrity;
  findings: Finding[];
  engine: string;
}

export interface TimelineSample {
  seq: number;
  release_ns: number;
  wake_ns: number;
  end_ns: number;
  latency_ns: number;
  exec_ns: number;
  response_ns: number;
  miss: number;
}

export interface DensityBucket {
  start: number;
  end: number;
  miss_fraction: number;
  max_response_ns: number;
}

export interface TimelineResponse {
  run_id: string;
  total: number;
  start: number;
  count: number;
  worst_seq: number;
  worst_start: number;
  period_ns: number;
  deadline_ns: number;
  samples: TimelineSample[];
  density: DensityBucket[];
}

export interface SeriesResponse {
  run_id: string;
  total: number;
  stride: number;
  deadline_ns: number;
  period_ns: number;
  seq: number[];
  latency_ns: number[];
  exec_ns: number[];
  response_ns: number[];
  miss: number[];
}

export interface HistogramResponse {
  metric: string;
  edges: number[];
  counts: number[];
  deadline_ns?: number;
}

export type Verdict = "REGRESSION" | "IMPROVEMENT" | "NO_CHANGE" | "INCONCLUSIVE";

export interface MetricResult {
  metric: Metric;
  percentile: number;
  baseline: number;
  candidate: number;
  delta: number;
  delta_pct: number | null;
  ci_low: number;
  ci_high: number;
  baseline_p50: number;
  candidate_p50: number;
  p50_delta_pct?: number | null;
  p50_ci_low?: number;
  p50_ci_high?: number;
  tail_verdict?: Verdict;
  p50_verdict?: Verdict;
  tail_threshold_pct?: number;
  p50_threshold_pct?: number;
  verdict: Verdict;
}

export interface NoiseInfo {
  calibrated: boolean;
  source?: string | null;
  factor?: number;
  floor_pct?: Record<string, number>;
  floor_miss?: number | null;
  repeat_run_id?: string | null;
}

export interface GateInfo {
  exit_code: number;
  outcome: "PASS" | "FAIL" | "INCONCLUSIVE";
  command: string;
  evidence: string;
}

export interface Evaluation {
  baseline_run_id: string;
  candidate_run_id: string;
  verdict: Verdict;
  reasons: string[];
  metrics: MetricResult[];
  baseline_miss_rate: number;
  candidate_miss_rate: number;
  miss_verdict: string;
  miss_ci_low?: number;
  miss_ci_high?: number;
  miss_tolerance?: number;
  block_length?: { baseline: number; candidate: number };
  warnings: string[];
  noise?: NoiseInfo;
  integrity?: { baseline: Integrity | null; candidate: Integrity | null };
  intelligence?: { summary: string; findings: Finding[]; engine: string };
  gate?: GateInfo;
}

export interface GateRecord {
  id: number;
  created_utc: string;
  baseline: string;
  candidate: string;
  verdict: Verdict;
  exit_code: number;
  source: string;
  summary: string;
  genuine: boolean;
  result?: Evaluation;
}

export interface TrendPoint {
  run_id: string;
  label: string;
  created_utc: string;
  source: Source;
  miss_rate: number;
  exec_p50: number | null;
  exec_p99: number | null;
  latency_p99: number | null;
  agent_version: string | null;
}

export interface ActivityItem {
  kind: "run" | "gate";
  at: string;
  title: string;
  ref: string;
  status: string | null;
  source: string;
}

export interface Overview {
  runs_total: number;
  runs_genuine: number;
  runs_synthetic: number;
  gates_total: number;
  gate_verdicts: Record<Verdict, number>;
  integrity: Record<IntegrityStatus, number>;
  latest: RunMeta | null;
  latest_gate: GateRecord | null;
  latest_genuine_gate: GateRecord | null;
  targets: string[];
  agent_versions: string[];
  trend: TrendPoint[];
  activity: ActivityItem[];
}

export type Metric = "response_ns" | "exec_ns" | "latency_ns";
