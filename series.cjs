'use strict';

const { createHash } = require('node:crypto');
const { compare } = require('./runs.cjs');

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return sorted[middle - 1] / 2 + sorted[middle] / 2;
}

function summarize(values) {
  const center = median(values);
  return {
    median: center,
    mad: median(values.map((value) => Math.abs(value - center))),
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function captureKey(run) {
  if (run.inputSha256) return 'input:' + run.inputSha256;
  const { comparisonReady, conditions, ...capture } = run;
  return 'summary:' + createHash('sha256').update(JSON.stringify(canonical(capture))).digest('hex');
}

function compareSeries(pairs, { dataKind } = {}) {
  if (!['synthetic', 'measured'].includes(dataKind)) {
    throw Error('Declare dataKind as synthetic or measured');
  }
  if (!Array.isArray(pairs) || pairs.length < 1 || pairs.length > 100) {
    throw Error('Expected 1 to 100 matched pairs');
  }

  const seen = new Set();
  const first = pairs[0];
  const details = [];
  let availableTailPairs = 0;
  for (const [index, pair] of pairs.entries()) {
    try {
      const { baseline, candidate } = pair;
      const paired = compare(baseline, candidate);
      if (index > 0) {
        compare(first.baseline, baseline);
        compare(first.candidate, candidate);
        for (const side of ['baseline', 'candidate']) {
          const reference = first[side].conditions;
          const run = pair[side].conditions;
          if (reference.participant !== run.participant || reference.buildSha256 !== run.buildSha256) {
            throw Error('Participant or build changed within the ' + side + ' group');
          }
        }
      }
      for (const run of [baseline, candidate]) {
        const key = captureKey(run);
        if (seen.has(key)) throw Error('A capture is reused in the series');
        seen.add(key);
      }

      const metrics = { ...paired.metrics };
      metrics.p50Ms = {
        a: baseline.frames.p50Ms, b: candidate.frames.p50Ms,
        difference: candidate.frames.p50Ms - baseline.frames.p50Ms,
      };
      const a = baseline.frames.low01Fps;
      const b = candidate.frames.low01Fps;
      if (a != null && b != null) {
        metrics.low01Fps = { a, b, difference: b - a };
        availableTailPairs++;
      }
      details.push({
        pair: index + 1,
        baseline: { samples: baseline.frames.samples, measuredMs: baseline.frames.measuredMs },
        candidate: { samples: candidate.frames.samples, measuredMs: candidate.frames.measuredMs },
        metrics,
      });
    } catch (error) {
      throw Error('Pair ' + (index + 1) + ': ' + error.message);
    }
  }

  const summary = {};
  const metrics = Object.keys(details[0].metrics).filter((name) => name !== 'low01Fps');
  if (availableTailPairs === pairs.length) metrics.push('low01Fps');
  for (const name of metrics) {
    summary[name] = Object.fromEntries(['a', 'b', 'difference'].map((side) =>
      [side, summarize(details.map((pair) => pair.metrics[name][side]))]));
  }

  const warnings = [];
  if (dataKind === 'synthetic') warnings.push('Synthetic inputs. No Minecraft performance was measured.');
  if (pairs.length < 3) warnings.push('Fewer than three matched pairs. Use at least three alternating pairs to inspect repeatability.');
  if (availableTailPairs < pairs.length) warnings.push('0.1% low is missing in at least one pair. The series summary omits this metric.');
  else if (pairs.some(({ baseline, candidate }) => Math.min(baseline.frames.samples, candidate.frames.samples) < 10000)) {
    warnings.push('At least one 0.1% low uses fewer than ten tail samples. Treat it as exploratory.');
  }
  if (first.baseline.collector.approximateQuantiles) warnings.push('The collector estimates frametime percentiles.');
  warnings.push('Conditions and data provenance are operator declarations. These summaries do not establish statistical significance.');

  const { minecraft, javaMajor, resolution, renderDistance, simulationDistance, fpsCap, vsync, warmupSeconds } = first.baseline.conditions;
  return {
    schema: 1,
    type: 'rezeal-performance-series',
    dataKind,
    baselineLabel: first.baseline.conditions.participant,
    candidateLabel: first.candidate.conditions.participant,
    conditions: { minecraft, javaMajor, resolution: [...resolution], renderDistance, simulationDistance, fpsCap, vsync, warmupSeconds },
    collector: { ...first.baseline.collector },
    pairs: details,
    summary,
    warnings,
  };
}

module.exports = { compareSeries };
