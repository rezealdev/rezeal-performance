import type { Buffer } from 'node:buffer';

export interface Conditions {
  participant: string;
  minecraft: string;
  javaMajor: number;
  hardwareSha256: string;
  worldSha256: string;
  settingsSha256: string;
  buildSha256: string;
  replaySha256: string;
  resolution: [number, number];
  renderDistance: number;
  simulationDistance: number;
  fpsCap: number;
  vsync: boolean;
  warmupSeconds: number;
}
export interface ApplicationConditions extends Omit<Conditions, 'minecraft' | 'javaMajor' | 'worldSha256' | 'renderDistance' | 'simulationDistance'> {
  application: string;
  scenarioSha256: string;
}

export interface Collector {
  id: 'presentmon-v1' | 'rezeal-render-loop';
  version?: string;
  metric: 'between-presents-ms' | 'frame-interval-ms';
  approximateQuantiles: boolean;
  maxBinRelativeWidth: number;
}

export interface Frames {
  samples: number;
  measuredMs: number;
  averageFps: number;
  low1Fps: number | null;
  low01Fps?: number | null;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  dropped: number;
  stuttersOver50Ms: number;
  stuttersOver100Ms: number;
  histogram?: number[];
}

export interface Run {
  schema: 1;
  type: 'rezeal-performance-run';
  client: { minecraft: string; core: string | null; configSchema: number | null };
  collector: Collector;
  frames: Frames;
  session: {
    wallMs: number | null;
    excludedGaps: number;
    stopReason: 'MANUAL' | 'CAPACITY' | 'DURATION' | 'WORLD_CHANGE' | 'EXTERNAL_CAPTURE';
    excludedInitialAnchor?: 0 | 1;
  };
  cpu: {
    scope: string;
    tickSamples: number;
    tickMeanMs: number | null;
    tickMaxMs: number | null;
    hudSamples: number;
    hudMeanMs: number | null;
    hudMaxMs: number | null;
  } | null;
  heapAtExport: { usedBytes: number; committedBytes: number; scope: string } | null;
  worldLoadMs: number | null;
  conditions: Conditions | null;
  comparisonReady: boolean;
  inputSha256?: string;
  dataKind?: DataKind;
}
export interface ApplicationRun extends Omit<Run, 'client' | 'conditions'> {
  client: { application: string; core: null; configSchema: null };
  conditions: ApplicationConditions;
}
export type BenchmarkRun = Run | ApplicationRun;

export type PairMetric = 'averageFps' | 'low1Fps' | 'p95Ms' | 'p99Ms'
  | 'stuttersOver50MsPerMinute' | 'stuttersOver100MsPerMinute';
export type SummaryStats = { median: number; mad: number; min: number; max: number };
export type Compared<T> = { a: T; b: T; difference: T };
export type SeriesMetrics<T> = Record<PairMetric | 'p50Ms', Compared<T>>
  & { low01Fps?: Compared<T> };
export interface Comparison {
  schema: 1;
  type: 'rezeal-performance-comparison';
  a: string;
  b: string;
  metrics: Record<PairMetric, Compared<number>>;
  scope: string;
  memory: string;
  worldLoad: string;
  dataKind?: DataKind;
}

export type DataKind = 'synthetic' | 'measured';
export interface MatchedPair<T extends BenchmarkRun = Run> { baseline: T; candidate: T }
export interface Series {
  schema: 1;
  type: 'rezeal-performance-series';
  dataKind: DataKind;
  baselineLabel: string;
  candidateLabel: string;
  conditions: Pick<Conditions, 'minecraft' | 'javaMajor' | 'resolution' | 'renderDistance'
    | 'simulationDistance' | 'fpsCap' | 'vsync' | 'warmupSeconds'>;
  collector: Collector;
  pairs: Array<{
    pair: number;
    baseline: Pick<Frames, 'samples' | 'measuredMs'>;
    candidate: Pick<Frames, 'samples' | 'measuredMs'>;
    metrics: SeriesMetrics<number>;
  }>;
  summary: SeriesMetrics<SummaryStats>;
  percentChanges?: Partial<Record<keyof SeriesMetrics<number>, SummaryStats | null>>;
  coverage?: { minFrames: number; minSeconds: number; maxSeconds: number };
  distribution?: { upperBoundsMs: number[]; baseline: number[]; candidate: number[] } | null;
  warnings: string[];
}

export interface ImportOptions<T = Conditions> {
  processId: number | string;
  swapchain: string;
  collectorVersion: string;
  runConditions: T;
  dataKind?: DataKind;
}
export interface ApplicationSeries extends Omit<Series, 'conditions'> {
  conditions: Pick<ApplicationConditions, 'application' | 'resolution' | 'fpsCap' | 'vsync' | 'warmupSeconds'>;
}
export type BenchmarkSeries = Series | ApplicationSeries;
export type ReportFormat = 'json' | 'markdown' | 'html';
export type QualityStatus = 'qualified' | 'limited' | 'inconclusive' | 'rejected';
export interface QualityAssessment { status: QualityStatus; reasons: string[]; series: BenchmarkSeries | null }
export interface GatePolicy {
  minPairs?: number;
  allowSynthetic?: boolean;
  thresholds: Partial<Record<keyof SeriesMetrics<number>, { maxRegressionPct: number } | { maxRegressionAbsolute: number }>>;
}
export interface LaboratoryReport {
  schema: 2;
  type: 'rezeal-performance-laboratory';
  softwareVersion: string;
  name: string;
  dataKind: DataKind;
  plan: { baselineRuns: number; candidateGroups: number; recommendation: string };
  observations: { profile: unknown; telemetry: unknown } | null;
  comparisons: Array<{
    label: string;
    quality: Omit<QualityAssessment, 'series'>;
    series: BenchmarkSeries | null;
    gate: { status: 'pass' | 'regression' | 'inconclusive'; reason?: string };
  }>;
  limitations: string[];
  integrity: { algorithm: 'sha256'; digest: string };
}
export function importPresentMon(bytes: Buffer, options: ImportOptions): Run;
export function importPresentMon(bytes: Buffer, options: ImportOptions<ApplicationConditions>): ApplicationRun;
export function importPresentMon(bytes: Buffer, options: ImportOptions<Conditions | ApplicationConditions>): BenchmarkRun;
export function validate<T extends BenchmarkRun>(run: T): T;
export function validate(run: unknown): BenchmarkRun;
export function qualifyCore(report: unknown, conditions: Conditions): Run;
export function compare(baseline: BenchmarkRun, candidate: BenchmarkRun): Comparison;
export function compareSeries(pairs: readonly MatchedPair[], options: { dataKind: DataKind }): Series;
export function compareSeries(pairs: readonly MatchedPair<ApplicationRun>[], options: { dataKind: DataKind }): ApplicationSeries;
export function compareSeries(pairs: readonly MatchedPair<BenchmarkRun>[], options: { dataKind: DataKind }): BenchmarkSeries;
export function renderReport(report: BenchmarkSeries, format: ReportFormat): string;
export function assessPairs(pairs: readonly MatchedPair<BenchmarkRun>[], dataKind: DataKind): QualityAssessment;
export function createSession(input: {
  name: string; dataKind: DataKind; baseline: readonly BenchmarkRun[];
  candidates: ReadonlyArray<{ name: string; runs: readonly BenchmarkRun[] }>; policy?: GatePolicy;
}): LaboratoryReport;
export function verifyLabReport(report: unknown): report is LaboratoryReport;
export function renderLabReport(report: LaboratoryReport, format: ReportFormat): string;
