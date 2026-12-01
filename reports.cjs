'use strict';

const METRICS = {
  averageFps: 'Average FPS',
  low1Fps: '1% low FPS',
  low01Fps: '0.1% low FPS',
  p50Ms: 'p50 frametime (ms)',
  p95Ms: 'p95 frametime (ms)',
  p99Ms: 'p99 frametime (ms)',
  stuttersOver50MsPerMinute: 'Stutters over 50 ms/min',
  stuttersOver100MsPerMinute: 'Stutters over 100 ms/min',
};
const FORMAT_NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

function html(value) {
  return String(value).replace(/[&<>"']/g, (character) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function markdown(value) {
  return html(value).replace(/[\\`*_{}\[\]()!|]/g, '\\$&').replace(/[\r\n]/g, ' ');
}

function number(value) {
  if (!Number.isFinite(value)) throw Error('Invalid report metric');
  return FORMAT_NUMBER.format(value);
}

function relative(report, metric) {
  const median = report.percentChanges?.[metric]?.median;
  if (median === undefined) return '—';
  return (median > 0 ? '+' : '') + number(median) + '%';
}

function metricLabel(report, key) {
  const label = METRICS[key] ?? key;
  return report.collector.id === 'presentmon-v1' ? label.replace(/ FPS$/, ' submission FPS') : label;
}

function conditionLines(report) {
  const c = report.conditions;
  const lines = [
    c.application ?? ('Minecraft ' + c.minecraft + ' / Java ' + c.javaMajor),
    c.resolution.join(' × ') + (c.application ? '' : ' / render distance ' + c.renderDistance + ' / simulation distance ' + c.simulationDistance),
    'FPS cap ' + (c.fpsCap || 'uncapped') + ' / VSync ' + (c.vsync ? 'on' : 'off') + ' / warm-up ' + c.warmupSeconds + ' s',
    'Collector ' + report.collector.id + (report.collector.version ? ' ' + report.collector.version : ''),
  ];
  if (report.collector.id === 'presentmon-v1') lines.push('Submission FPS counts frames submitted by the application. Displayed FPS is unavailable in this report.');
  if (report.coverage) {
    const { minFrames, minSeconds, maxSeconds } = report.coverage;
    lines.push('Coverage: at least ' + number(minFrames) + ' intervals per run / '
      + number(minSeconds) + '–' + number(maxSeconds) + ' seconds');
  }
  return lines;
}

function renderMarkdown(report) {
  const lines = [
    report.conditions.application ? '# Application benchmark series' : '# Minecraft benchmark series', '',
    '**' + markdown(report.dataKind) + '** · ' + report.pairs.length + ' matched pairs.',
    '', ...conditionLines(report).map((line) => '- ' + markdown(line)), '',
    '| Metric | Baseline median (' + markdown(report.baselineLabel) + ') | Candidate median (' + markdown(report.candidateLabel)
      + ') | Paired median Δ | Paired Δ MAD | Paired median % |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const [key, values] of Object.entries(report.summary)) {
    lines.push('| ' + markdown(metricLabel(report, key)) + ' | ' + [values.a.median, values.b.median,
      values.difference.median, values.difference.mad].map(number).join(' | ') + ' | ' + relative(report, key) + ' |');
  }
  lines.push('', '## Per-pair p99 frametime', '',
    '| Pair | Baseline (ms) | Candidate (ms) |', '|---:|---:|---:|');
  for (const pair of report.pairs) {
    const { a, b } = pair.metrics.p99Ms;
    lines.push('| ' + [pair.pair, a, b].map(number).join(' | ') + ' |');
  }
  lines.push('', '## Interpretation', '', ...report.warnings.map((warning) => '- ' + markdown(warning)), '');
  return lines.join('\n');
}

function chart(report, metric, title) {
  const runs = report.pairs.map(({ metrics }) => [metrics[metric].a, metrics[metric].b]);
  const maximum = Math.max(...runs.flat());
  if (!(maximum > 0 && Number.isFinite(maximum))) throw Error('Invalid report chart');
  const grid = [0, 1, 2, 3, 4].map((tick) => {
    const y = 200 - tick * 42;
    const label = html(number(maximum * (tick / 4)));
    return '<line x1="76" x2="680" y1="' + y + '" y2="' + y + '"/><text x="70" y="' + (y + 4) + '">' + label + '</text>';
  }).join('');
  const rails = ['#2359bb', '#9b3f23'].map((color, side) => {
    const points = runs.map((pair, index) => {
      const x = 90 + 570 * (runs.length === 1 ? 0.5 : index / (runs.length - 1));
      const y = 200 - 168 * (pair[side] / maximum);
      return [x, y];
    });
    return '<polyline stroke="' + color + '" points="' + points.map((point) => point.join(',')).join(' ')
      + '"/>' + points.map(([x, y]) => '<circle fill="' + color + '" cx="' + x + '" cy="' + y + '" r="3"/>').join('');
  }).join('');
  return '<svg viewBox="0 0 710 232" role="img" aria-label="' + html(title) + '"><title>' + html(title) + '</title>'
    + grid + rails + '<text x="415" y="225">Matched pair order</text></svg>';
}

function distributionTable(distribution) {
  if (!distribution) return '<p>Frametime distribution is unavailable for reports without compatible interval counts.</p>';
  const { upperBoundsMs, baseline, candidate } = distribution;
  const totals = [baseline, candidate].map(bins => bins.reduce((sum, count) => sum + count, 0));
  const rows = baseline.map((_, index) => {
    const label = index === 0 ? '≤ ' + upperBoundsMs[index]
      : index === upperBoundsMs.length ? '> ' + upperBoundsMs[index - 1]
        : '> ' + upperBoundsMs[index - 1] + ' to ' + upperBoundsMs[index];
    const cells = [baseline, candidate].map((bins, side) => {
      const percentage = 100 * (bins[index] / totals[side]);
      return '<td><span class="bar" aria-hidden="true" style="--bar:' + percentage.toFixed(3)
        + '%"></span>' + html(number(percentage)) + '%</td>';
    });
    return '<tr><th scope="row">' + html(label) + '</th>' + cells.join('') + '</tr>';
  });
  return '<p>Each run contributes its recorded intervals. Percentages are weighted by interval count.</p>'
    + '<div class="scroll"><table class="distribution"><thead><tr><th>Interval bin (ms)</th><th>Baseline</th><th>Candidate</th>'
    + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
}

const REPORT_STYLE = 'body{font:1rem/1.55 system-ui;margin:2rem auto;padding:0 1rem;max-width:58rem;color:#222;background:#fdfdfd}'
  + 'section,figure{margin:2rem 0}table{width:100%;border-collapse:collapse}th,td{padding:.45rem;text-align:left;border-bottom:1px solid #ccc}'
  + 'td{font-variant-numeric:tabular-nums}.scroll{overflow-x:auto}svg{width:100%;min-width:23rem;background:#fff;border:1px solid #ddd}'
  + 'svg text{font:13px system-ui;text-anchor:end;fill:#333}line{stroke:#ddd}polyline{fill:none;stroke-width:2}.baseline{color:#2359bb}.candidate{color:#9b3f23}'
  + '.distribution td{min-width:8rem}.bar{display:block;width:var(--bar);height:.25rem;background:#2359bb}.distribution td:last-child .bar{background:#9b3f23}';
function reportHtml(title, body) {
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<title>' + html(title) + '</title><style>' + REPORT_STYLE + ' pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>'
    + '<main><h1>' + html(title) + '</h1>' + body + '</main></html>\n';
}

function seriesHtmlBody(report) {
  const rows = Object.entries(report.summary).map(([key, values]) =>
    '<tr><th scope="row">' + html(metricLabel(report, key)) + '</th>'
    + [values.a.median, values.b.median, values.difference.median, values.difference.mad]
      .map((value) => '<td>' + html(number(value)) + '</td>').join('') + '<td>' + html(relative(report, key)) + '</td></tr>').join('');
  const pairs = report.pairs.map(({ pair, metrics, baseline, candidate }) =>
    '<tr>' + [pair, metrics.averageFps.a, metrics.averageFps.b, metrics.p99Ms.a, metrics.p99Ms.b,
      baseline.samples, candidate.samples].map((value) => '<td>' + html(number(value)) + '</td>').join('') + '</tr>').join('');
  const fpsTitle = metricLabel(report, 'averageFps') + ' by matched pair';
  const fps = report.collector.id === 'presentmon-v1' ? ' submission FPS' : ' FPS';
  return '<p><strong>' + html(report.dataKind)
    + '</strong> · ' + html(number(report.pairs.length)) + ' matched pairs</p><ul>'
    + conditionLines(report).map((line) => '<li>' + html(line) + '</li>').join('') + '</ul>'
    + '<section><h2>Series summary</h2><div class="scroll"><table><thead><tr><th>Metric</th><th>Baseline median (' + html(report.baselineLabel)
    + ')</th><th>Candidate median (' + html(report.candidateLabel) + ')</th><th>Paired median Δ</th><th>Paired Δ MAD</th><th>Paired median %</th></tr></thead><tbody>'
    + rows + '</tbody></table></div></section><section><h2>Frame pacing and consistency</h2>'
    + '<p><span class="baseline">Baseline · ' + html(report.baselineLabel) + '</span> / <span class="candidate">Candidate · '
    + html(report.candidateLabel) + '</span></p><figure class="scroll">' + chart(report, 'averageFps', fpsTitle)
    + '<figcaption>' + html(fpsTitle) + '</figcaption></figure><figure class="scroll">' + chart(report, 'p99Ms', 'p99 frametime in milliseconds by matched pair')
    + '<figcaption>p99 frametime by matched pair. Lower frametime means shorter presentation intervals.</figcaption></figure>'
    + '<div class="scroll"><table><thead><tr><th>Pair</th><th>Baseline' + fps + '</th><th>Candidate' + fps + '</th><th>Baseline p99 ms</th><th>Candidate p99 ms</th>'
    + '<th>Baseline samples</th><th>Candidate samples</th></tr></thead><tbody>' + pairs + '</tbody></table></div></section>'
    + '<section><h2>Frametime distribution</h2>' + distributionTable(report.distribution) + '</section>'
    + '<section><h2>Interpretation</h2><ul>' + report.warnings.map((warning) => '<li>' + html(warning) + '</li>').join('')
    + '</ul></section>';
}

function renderReport(report, format) {
  if (report?.type !== 'rezeal-performance-series') throw Error('Expected a benchmark series report');
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  if (format === 'markdown') return renderMarkdown(report);
  if (format === 'html') return reportHtml(report.conditions.application ? 'Application benchmark series' : 'Minecraft benchmark series', seriesHtmlBody(report));
  throw Error('Invalid format. Use json, markdown, or html.');
}

module.exports = { renderReport, html, markdown, reportHtml, seriesHtmlBody };
