'use strict';

const { compareSeries, pairedPercent } = require('./series.cjs');

const DIRECTIONS = new Map([
  ['averageFps', -1], ['low1Fps', -1], ['low01Fps', -1],
  ['p50Ms', 1], ['p95Ms', 1], ['p99Ms', 1],
  ['stuttersOver50MsPerMinute', 1], ['stuttersOver100MsPerMinute', 1],
]);

function validatePolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)
      || Object.keys(policy).some((key) => !['minPairs', 'thresholds', 'allowSynthetic'].includes(key))) {
    throw Error('Expected a gate policy with thresholds and optional minPairs and allowSynthetic.');
  }
  const { minPairs = 3, allowSynthetic = false, thresholds } = policy;
  if (!Number.isInteger(minPairs) || minPairs < 3 || minPairs > 100 || typeof allowSynthetic !== 'boolean') {
    throw Error('Gate policy requires minPairs from 3 to 100 and a Boolean allowSynthetic.');
  }
  if (!thresholds || typeof thresholds !== 'object' || Array.isArray(thresholds) || !Object.keys(thresholds).length) {
    throw Error('Gate policy requires at least one metric threshold.');
  }
  const rules = [];
  for (const [metric, threshold] of Object.entries(thresholds)) {
    if (!DIRECTIONS.has(metric)) throw Error('Gate policy includes an unsupported metric.');
    const keys = threshold && typeof threshold === 'object' && !Array.isArray(threshold) ? Object.keys(threshold) : [];
    const field = keys[0];
    if (keys.length !== 1 || !['maxRegressionPct', 'maxRegressionAbsolute'].includes(field)
        || !Number.isFinite(threshold[field]) || threshold[field] < 0) {
      throw Error('Gate policy for ' + metric + ' requires one finite non-negative regression threshold.');
    }
    rules.push({ metric, unit: field === 'maxRegressionPct' ? 'percent' : 'absolute', limit: threshold[field] });
  }
  return { minPairs, allowSynthetic, rules };
}

function evaluateGate(loadInputs, rawPolicy) {
  const { minPairs, allowSynthetic, rules } = validatePolicy(rawPolicy);
  const outcome = { schema: 1, type: 'rezeal-performance-gate' };
  function incomplete(reason, context = {}) {
    return { ...outcome, ...context, status: 'inconclusive', reason, minPairs, metrics: [] };
  }

  let series;
  try {
    const { pairs, dataKind } = loadInputs();
    series = compareSeries(pairs, { dataKind });
  } catch (error) {
    return incomplete('Benchmark inputs are incomplete or incompatible. ' + error.message);
  }

  const context = { dataKind: series.dataKind, pairs: series.pairs.length };
  if (series.dataKind === 'synthetic' && !allowSynthetic) return incomplete('Policy requires measured inputs.', context);
  if (series.pairs.length < minPairs) return incomplete('Too few matched pairs for this gate policy.', context);
  if (series.coverage.maxSeconds > series.coverage.minSeconds * 1.1) {
    return incomplete('Run lengths differ by more than 10%. Verify matching routes and collection durations.', context);
  }

  const votesNeeded = Math.ceil(2 * series.pairs.length / 3);
  const metrics = rules.map(({ metric, unit, limit }) => {
    const details = { metric, unit, limit, votesNeeded };
    if (metric === 'low01Fps' && series.coverage.minFrames < 10000) {
      return { ...details, status: 'inconclusive', reason: '0.1% low requires at least 10000 intervals per run for the gate.' };
    }

    const direction = DIRECTIONS.get(metric);
    const values = series.pairs.map((pair) => {
      const values = pair.metrics[metric];
      if (!values) return null;
      const change = unit === 'percent' ? pairedPercent(values.a, values.b) : values.difference;
      return change === null ? null : direction * change;
    });
    if (values.some((value) => value === null)) {
      return { ...details, status: 'inconclusive', reason: 'Metric missing or percentage undefined at a zero baseline.' };
    }

    const votesOverLimit = values.filter((value) => value > limit && value - limit > Math.max(1, limit) * 1e-12).length;
    const summary = unit === 'percent' ? series.percentChanges[metric] : series.summary[metric].difference;
    const medianRegression = direction * summary.median;
    const status = votesOverLimit >= votesNeeded ? 'regression' : votesOverLimit > 0 ? 'inconclusive' : 'pass';
    return { ...details, status, medianRegression: medianRegression || 0, votesOverLimit };
  });

  const status = metrics.some((metric) => metric.status === 'regression') ? 'regression'
    : metrics.some((metric) => metric.status === 'inconclusive') ? 'inconclusive' : 'pass';
  return {
    ...outcome, ...context, status, minPairs, metrics,
    interpretation: 'Threshold and repeatability check for the supplied pairs. It does not establish statistical significance.',
  };
}

const EXIT_CODES = Object.freeze({ pass: 0, regression: 2, inconclusive: 3 });
module.exports = { evaluateGate, validatePolicy, EXIT_CODES };
