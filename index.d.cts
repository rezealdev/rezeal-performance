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
}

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
}

export type DataKind = 'synthetic' | 'measured';
export interface MatchedPair { baseline: Run; candidate: Run }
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

export function importPresentMon(bytes: Buffer, options: {
  processId: number | string;
  swapchain: string;
  collectorVersion: string;
  runConditions: Conditions;
}): Run;
export function validate(run: unknown): Run;
export function qualifyCore(report: unknown, conditions: Conditions): Run;
export function compare(baseline: Run, candidate: Run): Comparison;
export function compareSeries(pairs: readonly MatchedPair[], options: { dataKind: DataKind }): Series;
export function renderReport(report: Series, format: 'json' | 'markdown' | 'html'): string;
