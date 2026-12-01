'use strict';

const { createHash } = require('node:crypto');
const { compareSeries, canonical } = require('./series.cjs');
const { evaluateGate, validatePolicy } = require('./gate.cjs');
const { renderReport, html, markdown, reportHtml, seriesHtmlBody } = require('./reports.cjs');
const { validate } = require('./runs.cjs');
const { reportObservations } = require('./telemetry.cjs');
const { version } = require('./package.json');

const LIMIT = 30;
const LABEL = /^[a-zA-Z0-9][a-zA-Z0-9 _.()+-]{0,47}$/;
const POLICY = Object.freeze({ minPairs: 3, thresholds: Object.freeze({
  averageFps: Object.freeze({ maxRegressionPct: 3 }),
  p99Ms: Object.freeze({ maxRegressionPct: 5 }),
}) });

function assessPairs(pairs, dataKind) {
  const quality = (status, reasons, series = null) => ({ status, reasons, series });
  if (!['synthetic', 'measured'].includes(dataKind)) return quality('rejected', ['Declare the session data origin.']);
  if (!Array.isArray(pairs) || !pairs.length) return quality('inconclusive', ['No matched pairs. Add a baseline and candidate run from the same setup.']);
  if (pairs.length > LIMIT) return quality('rejected', ['A session group supports at most ' + LIMIT + ' pairs.']);
  if (pairs.some(pair => !pair?.baseline || !pair?.candidate)) return quality('inconclusive', ['A run is missing from a pair. Add the missing baseline or candidate run.']);
  const runs = pairs.flatMap(({ baseline, candidate }) => [baseline, candidate]);
  try {
    for (const run of runs) validate(run);
  } catch (error) {
    return quality('rejected', [error.message + ' Reimport the original capture or replace the invalid run.']);
  }
  if (runs.some(run => run.dataKind && run.dataKind !== dataKind)) {
    return quality('rejected', ['Run provenance differs from the declared session origin. Use only measured runs or only synthetic runs in a session.']);
  }
  const reasons = [];
  if (runs.some(run => run.session.excludedGaps > 0 || run.frames.dropped > 0)) reasons.push('At least one run contains recording interruptions or dropped capture intervals. Record again with the target rendering throughout.');
  if (runs.some(run => run.frames.samples < 3000)) reasons.push('At least one run has fewer than 3,000 frame intervals. Increase the recording time.');
  if (runs.some(run => run.frames.measuredMs < 30000)) reasons.push('At least one run covers less than 30 seconds. Record at least 30 seconds of usable activity.');
  if (runs.some(run => !run.conditions)) reasons.push('Measurement conditions are missing. Declare the actual settings for each run before comparing.');
  if (runs.some(run => run.frames.low1Fps === null)) reasons.push('The 1% low is missing. Reimport the raw intervals or capture the run again.');
  if (reasons.length) return quality('limited', reasons);
  let series;
  try {
    series = compareSeries(pairs, { dataKind });
  } catch (error) {
    return quality('rejected', [error.message + ' Compare runs with matching recorded conditions and collector settings.']);
  }
  if (pairs.length < 3) reasons.push('At least three matched pairs are needed to inspect repeatability. Add pairs using the same conditions and alternate the run order.');
  if (series.coverage.maxSeconds > series.coverage.minSeconds * 1.1) reasons.push(
    'Recorded durations differ by more than 10% (' + series.coverage.minSeconds.toFixed(2)
    + ' to ' + series.coverage.maxSeconds.toFixed(2) + ' seconds). Check route timing and interruptions.');
  for (const metric of ['averageFps', 'p99Ms']) {
    const { a, b } = series.summary[metric];
    if ([a, b].some(value => value.mad > value.median * 0.1)) reasons.push(
      (metric === 'averageFps' ? (series.collector.id === 'presentmon-v1' ? 'Mean submission FPS' : 'Mean FPS') : 'p99 frametime')
      + ' exceeds the 10% median absolute deviation limit (baseline '
      + (100 * (a.mad / a.median)).toFixed(2) + '%, candidate '
      + (100 * (b.mad / b.median)).toFixed(2) + '%). Repeat the matched route and check foreground, background load, and settings.');
  }
  if (reasons.length) return quality('inconclusive', reasons, series);
  if (!series.distribution) reasons.push('Frametime distribution is missing in at least one run. Reimport the source intervals with a collector that provides compatible counts.');
  if (!series.summary.low01Fps || series.coverage.minFrames < 10000) reasons.push('The 0.1% low is missing or has fewer than ten tail samples in a run. Capture at least 10,000 intervals per run for the 0.1% low gate.');
  if (series.collector.approximateQuantiles) reasons.push('The collector estimates frametime percentiles. For exact percentiles, use the same interval-based collector for every run.');
  return quality(reasons.length ? 'limited' : 'qualified',
    reasons.length ? reasons : ['Matched conditions, sufficient coverage and acceptable repeatability under the session rules.'], series);
}

function digest(payload) {
  return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
}

function createSession({ name, dataKind, baseline, candidates, policy = POLICY }, observed = {}) {
  if (typeof name !== 'string' || !LABEL.test(name) || name !== name.trim()) throw Error('Provide a short, non-identifying session label.');
  if (!['synthetic', 'measured'].includes(dataKind)) throw Error('Declare the session data origin.');
  validatePolicy(policy);
  if (!Array.isArray(baseline) || !baseline.length || baseline.length > LIMIT
      || !Array.isArray(candidates) || !candidates.length || candidates.length > 5) throw Error('Use 1–30 baseline runs and 1–5 candidate groups.');
  const names = new Set();
  const comparisons = candidates.map(group => {
    if (!group || typeof group.name !== 'string' || !LABEL.test(group.name) || group.name !== group.name.trim()
        || !Array.isArray(group.runs) || group.runs.length > LIMIT || names.has(group.name)) {
      throw Error('Candidate group labels must be unique and groups must have at most 30 runs.');
    }
    names.add(group.name);
    const pairs = baseline.map((run, index) => ({ baseline: run, candidate: group.runs[index] }));
    const result = group.runs.length === baseline.length
      ? assessPairs(pairs, dataKind)
      : { status: 'inconclusive', reasons: ['Baseline and candidate run counts differ. Give each baseline run one matching candidate run, in the same order.'], series: null };
    const gate = result.series && result.status !== 'inconclusive'
      ? evaluateGate(() => ({ pairs, dataKind }), policy)
      : { status: 'inconclusive', reason: 'The pair quality does not support a gate decision.' };
    return { label: group.name, quality: { status: result.status, reasons: result.reasons }, series: result.series, gate };
  });
  const payload = {
    schema: 2, type: 'rezeal-performance-laboratory', softwareVersion: version, name, dataKind,
    plan: { baselineRuns: baseline.length, candidateGroups: comparisons.length, recommendation: 'Alternate participant order across at least three matched pairs.' },
    observations: dataKind === 'measured' ? reportObservations(observed) : null,
    comparisons,
    limitations: ['Conditions and provenance are operator declarations. The hash checks content integrity only.',
      'Host observations, if included, are local snapshots outside the benchmark runs.',
      'Frame and threshold summaries do not establish statistical significance.'],
  };
  return { ...payload, integrity: { algorithm: 'sha256', digest: digest(payload) } };
}

function verifyLabReport(report) {
  try {
    if (!report || report.type !== 'rezeal-performance-laboratory' || report.schema !== 2) return false;
    const { integrity, ...payload } = report;
    return integrity?.algorithm === 'sha256' && integrity.digest === digest(payload);
  } catch { return false; }
}

function renderLabReport(report, format) {
  if (!verifyLabReport(report)) throw Error('Laboratory report integrity check failed.');
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  const lines = ['Report schema ' + report.schema + ' / Rezeal Performance ' + report.softwareVersion,
    report.dataKind === 'synthetic' ? 'Synthetic inputs' : 'Measured inputs (operator declared)',
    'SHA-256: ' + report.integrity.digest, ...report.limitations];
  const gateLines = gate => [gate.reason, ...(gate.metrics ?? []).map(metric =>
    metric.metric + ' · ' + metric.status + ' · limit ' + metric.limit + ' ' + metric.unit
    + (metric.medianRegression === undefined ? '' : ' · observed median loss ' + metric.medianRegression))].filter(Boolean);
  if (format === 'markdown') {
    const groups = report.comparisons.map(({ label, quality, gate, series }) =>
      ['## ' + markdown(label), '**' + markdown(quality.status) + '** · gate ' + markdown(gate.status),
        ...[...quality.reasons, ...gateLines(gate)].map(reason => '- ' + markdown(reason)), series ? renderReport(series, format) : ''].join('\n\n'));
    const observed = report.observations
      ? ['## Host observations', ...Object.entries(report.observations).filter(([, value]) => value !== null)
        .map(([label, value]) => '- ' + markdown(label) + ' ' + markdown(JSON.stringify(value)))] : [];
    return ['# ' + markdown(report.name), ...lines.map(markdown), ...observed, ...groups].join('\n\n') + '\n';
  }
  if (format !== 'html') throw Error('Choose JSON, Markdown, or HTML.');
  const groups = report.comparisons.map(({ label, quality, gate, series }) => {
    return '<section><h2>' + html(label) + '</h2><p>' + html(quality.status) + ' · gate ' + html(gate.status)
      + '</p><ul>' + [...quality.reasons, ...gateLines(gate)].map(reason => '<li>' + html(reason) + '</li>').join('') + '</ul>'
      + (series ? seriesHtmlBody(series) : '') + '</section>';
  });
  const observations = report.observations && Object.values(report.observations).some(Boolean)
    ? '<section><h2>Host observations</h2><pre>' + html(JSON.stringify(report.observations, null, 2)) + '</pre></section>' : '';
  return reportHtml(report.name, lines.map(line => '<p>' + html(line) + '</p>').join('') + observations + groups.join(''));
}

module.exports = { assessPairs, createSession, verifyLabReport, renderLabReport };
