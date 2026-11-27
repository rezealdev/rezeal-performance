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

function conditionLines(report) {
  const c = report.conditions;
  return [
    'Minecraft ' + c.minecraft + ' / Java ' + c.javaMajor,
    c.resolution.join(' × ') + ' / render distance ' + c.renderDistance + ' / simulation distance ' + c.simulationDistance,
    'FPS cap ' + (c.fpsCap || 'uncapped') + ' / VSync ' + (c.vsync ? 'on' : 'off') + ' / warm-up ' + c.warmupSeconds + ' s',
    'Collector ' + report.collector.id + (report.collector.version ? ' ' + report.collector.version : ''),
  ];
}

function renderMarkdown(report) {
  const lines = [
    '# Minecraft benchmark series', '',
    '**' + markdown(report.dataKind) + '** · ' + report.pairs.length + ' matched pairs.',
    '', ...conditionLines(report).map((line) => '- ' + markdown(line)), '',
    '| Metric | Baseline median (' + markdown(report.baselineLabel) + ') | Candidate median (' + markdown(report.candidateLabel)
      + ') | Paired median Δ | Paired Δ MAD |',
    '|---|---:|---:|---:|---:|',
  ];
  for (const [key, values] of Object.entries(report.summary)) {
    lines.push('| ' + markdown(METRICS[key] ?? key) + ' | ' + [values.a.median, values.b.median,
      values.difference.median, values.difference.mad].map(number).join(' | ') + ' |');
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

function chart(report) {
  const p99 = report.pairs.map(({ metrics }) => [metrics.p99Ms.a, metrics.p99Ms.b]);
  const maximum = Math.max(...p99.flat());
  number(maximum);
  const grid = [0, 1, 2, 3, 4].map((tick) => {
    const y = 200 - tick * 42;
    const label = html(number(maximum * (tick / 4)));
    return '<line x1="76" x2="680" y1="' + y + '" y2="' + y + '"/><text x="70" y="' + (y + 4) + '">' + label + '</text>';
  }).join('');
  const rails = ['#2359bb', '#9b3f23'].map((color, side) => {
    const points = p99.map((pair, index) => {
      const x = 90 + 570 * (p99.length === 1 ? 0.5 : index / (p99.length - 1));
      const y = 200 - 168 * (pair[side] / maximum);
      return [x, y];
    });
    return '<polyline stroke="' + color + '" points="' + points.map((point) => point.join(',')).join(' ')
      + '"/>' + points.map(([x, y]) => '<circle fill="' + color + '" cx="' + x + '" cy="' + y + '" r="3"/>').join('');
  }).join('');
  return '<svg viewBox="0 0 710 232" role="img" aria-labelledby="graph-title"><title id="graph-title">p99 frametime in milliseconds by matched pair</title>'
    + grid + rails + '<text x="415" y="225">Matched pair order</text></svg>';
}

function renderHtml(report) {
  const rows = Object.entries(report.summary).map(([key, values]) =>
    '<tr><th scope="row">' + html(METRICS[key] ?? key) + '</th>'
    + [values.a.median, values.b.median, values.difference.median, values.difference.mad]
      .map((value) => '<td>' + html(number(value)) + '</td>').join('') + '</tr>').join('');
  const pairs = report.pairs.map(({ pair, metrics, baseline, candidate }) =>
    '<tr>' + [pair, metrics.averageFps.a, metrics.averageFps.b, metrics.p99Ms.a, metrics.p99Ms.b,
      baseline.samples, candidate.samples].map((value) => '<td>' + html(number(value)) + '</td>').join('') + '</tr>').join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<title>Minecraft benchmark series</title><style>body{font:1rem/1.55 system-ui;margin:2rem auto;padding:0 1rem;max-width:58rem;color:#222;background:#fdfdfd}'
    + 'section,figure{margin:2rem 0}table{width:100%;border-collapse:collapse}th,td{padding:.45rem;text-align:left;border-bottom:1px solid #ccc}'
    + 'td{font-variant-numeric:tabular-nums}.scroll{overflow-x:auto}svg{width:100%;min-width:23rem;background:#fff;border:1px solid #ddd}'
    + 'svg text{font:13px system-ui;text-anchor:end;fill:#333}line{stroke:#ddd}polyline{fill:none;stroke-width:2}.baseline{color:#2359bb}.candidate{color:#9b3f23}</style>'
    + '<main><h1>Minecraft benchmark series</h1><p><strong>' + html(report.dataKind)
    + '</strong> · ' + html(number(report.pairs.length)) + ' matched pairs</p><ul>'
    + conditionLines(report).map((line) => '<li>' + html(line) + '</li>').join('') + '</ul>'
    + '<section><h2>Series summary</h2><div class="scroll"><table><thead><tr><th>Metric</th><th>Baseline median (' + html(report.baselineLabel)
    + ')</th><th>Candidate median (' + html(report.candidateLabel) + ')</th><th>Paired median Δ</th><th>Paired Δ MAD</th></tr></thead><tbody>'
    + rows + '</tbody></table></div></section><section><h2>p99 frametime by pair</h2><figure class="scroll">'
    + chart(report) + '<figcaption><span class="baseline">Baseline · ' + html(report.baselineLabel)
    + '</span> / <span class="candidate">Candidate · ' + html(report.candidateLabel) + '</span>. Lower frametime means shorter presentation intervals.</figcaption></figure>'
    + '<div class="scroll"><table><thead><tr><th>Pair</th><th>Baseline FPS</th><th>Candidate FPS</th><th>Baseline p99 ms</th><th>Candidate p99 ms</th>'
    + '<th>Baseline samples</th><th>Candidate samples</th></tr></thead><tbody>' + pairs + '</tbody></table></div></section>'
    + '<section><h2>Interpretation</h2><ul>' + report.warnings.map((warning) => '<li>' + html(warning) + '</li>').join('')
    + '</ul></section></main></html>\n';
}

function renderReport(report, format) {
  if (report?.type !== 'rezeal-performance-series') throw Error('Expected a benchmark series report');
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  if (format === 'markdown') return renderMarkdown(report);
  if (format === 'html') return renderHtml(report);
  throw Error('Invalid format. Use json, markdown, or html.');
}

module.exports = { renderReport };
