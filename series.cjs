'use strict';

const { createHash } = require('node:crypto');
const { compare, FRAME_BOUNDS } = require('./runs.cjs');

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

function pairedPercent(a, b) {
  if (a === 0) return null;
  const value = ((b - a) / a) * 100;
  return Number.isFinite(value) ? value : null;
}

function frametimeDistribution(pairs) {
  const captures = pairs.flatMap(({ baseline, candidate }) => [baseline.frames, candidate.frames]);
  if (!captures.every((frames) => frames.histogram)) return null;
  const totals = { baseline: Array(FRAME_BOUNDS.length + 1).fill(0), candidate: Array(FRAME_BOUNDS.length + 1).fill(0) };
  for (const pair of pairs) {
    for (const side of ['baseline', 'candidate']) {
      pair[side].frames.histogram.forEach((count, index) => { totals[side][index] += count; });
    }
  }
  if (!Object.values(totals).every(bins => Number.isSafeInteger(bins.reduce((sum, n) => sum + n, 0)))) return null;
  return { upperBoundsMs: [...FRAME_BOUNDS], ...totals };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function captureKey(run) {
  if (run.inputSha256) return 'input:' + run.inputSha256;
  const { comparisonReady, conditions, dataKind, ...capture } = run;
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
      if ([baseline, candidate].some(run => run.dataKind && run.dataKind !== dataKind)) {
        throw Error('Run provenance differs from the declared series origin');
      }
      if (index > 0) {
        for (const side of ['baseline', 'candidate']) {
          try {
            compare(first[side], pair[side]);
          } catch (error) {
            throw Error('In the ' + side + ' group, compared with pair 1: ' + error.message);
          }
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
  const percentChanges = {};
  const metrics = Object.keys(details[0].metrics).filter((name) => name !== 'low01Fps');
  if (availableTailPairs === pairs.length) metrics.push('low01Fps');
  for (const name of metrics) {
    summary[name] = Object.fromEntries(['a', 'b', 'difference'].map((side) =>
      [side, summarize(details.map((pair) => pair.metrics[name][side]))]));
    const relative = details.map((pair) => pairedPercent(pair.metrics[name].a, pair.metrics[name].b));
    percentChanges[name] = relative.every((value) => value !== null) ? summarize(relative) : null;
  }

  const warnings = [];
  const distribution = frametimeDistribution(pairs);
  const coverage = details.flatMap(({ baseline, candidate }) => [baseline, candidate]);
  const minFrames = Math.min(...coverage.map((run) => run.samples));
  const durations = coverage.map((run) => run.measuredMs);
  const minSeconds = Math.min(...durations) / 1000;
  const maxSeconds = Math.max(...durations) / 1000;
  if (dataKind === 'synthetic') warnings.push(first.baseline.conditions.application
    ? 'Synthetic inputs. No application performance was measured.' : 'Synthetic inputs. No Minecraft performance was measured.');
  if (pairs.length < 3) warnings.push('Fewer than three matched pairs. Use at least three alternating pairs to inspect repeatability.');
  if (availableTailPairs < pairs.length) warnings.push('0.1% low is missing in at least one pair. The series summary omits this metric.');
  else if (pairs.some(({ baseline, candidate }) => Math.min(baseline.frames.samples, candidate.frames.samples) < 10000)) {
    warnings.push('At least one 0.1% low uses fewer than ten tail samples. Treat it as exploratory.');
  }
  if (first.baseline.collector.approximateQuantiles) warnings.push('The collector estimates frametime percentiles.');
  if (maxSeconds > minSeconds * 1.1) warnings.push('Run lengths differ by more than 10%. Check that each capture covers the same route.');
  if (Object.values(percentChanges).some((value) => value === null)) warnings.push('Some percentage changes are unavailable, for example when a baseline stutter rate is zero.');
  if (!distribution) warnings.push('Frametime distribution is unavailable unless all runs include compatible interval counts.');
  warnings.push('Conditions and data provenance are operator declarations. These summaries do not establish statistical significance.');

  const { application, minecraft, javaMajor, resolution, renderDistance, simulationDistance, fpsCap, vsync, warmupSeconds } = first.baseline.conditions;
  return {
    schema: 1,
    type: 'rezeal-performance-series',
    dataKind,
    baselineLabel: first.baseline.conditions.participant,
    candidateLabel: first.candidate.conditions.participant,
    conditions: { ...(application ? { application } : { minecraft, javaMajor, renderDistance, simulationDistance }),
      resolution: [...resolution], fpsCap, vsync, warmupSeconds },
    collector: { ...first.baseline.collector },
    pairs: details,
    summary,
    percentChanges,
    coverage: { minFrames, minSeconds, maxSeconds },
    distribution,
    warnings,
  };
}

module.exports = { compareSeries, pairedPercent, canonical };
