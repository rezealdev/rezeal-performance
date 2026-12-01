'use strict';

const $ = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role=tab]')];
const incoming = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(incoming)) {
  sessionStorage.setItem('rezeal-studio-session', incoming);
  history.replaceState(null, '', location.pathname);
}
const token = sessionStorage.getItem('rezeal-studio-session');
const runs = { baseline: [], candidate: [] };
let cache;
let selectedCapture;
let selectedReport;
let reportRevision = 0;
let timer;
let recordingId;
let charts = [];
let currentPage = 'overview';
let targetSelections = new Map();
let monitorTimer;
let monitorPending = false;
let monitorCaptureInfo;
let sessionPlan;
const captureAllowed = () => cache?.platform === 'win32';

function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (css) node.className = css;
  return node;
}
function button(text, callback, css) {
  const control = element('button', text, css);
  control.type = 'button';
  control.onclick = () => perform(callback, control);
  return control;
}
function show(kind, message) {
  const node = $(kind);
  node.textContent = message;
  node.hidden = !message;
}
async function perform(task, control) {
  show('error', '');
  if (control) control.disabled = true;
  try { await task(); }
  catch (error) { show('error', error.message); }
  finally { if (control) control.disabled = false; }
}
async function request(url, body, raw = false) {
  if (!token) throw Error('Open the private studio URL printed in the local terminal.');
  const options = { headers: { 'x-rezeal-token': token } };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  if (!response.ok) throw Error((await response.json()).error || 'Local request failed.');
  return raw ? response : response.json();
}
const route = (suffix) => '/api/' + suffix;
const forId = (suffix, id) => route(suffix) + '?id=' + encodeURIComponent(id);
const time = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const number = (value) => Number.isFinite(value) ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value) : '—';

function page(name, focus = false) {
  if (name !== currentPage) {
    show('notice', '');
    show('error', '');
    currentPage = name;
  }
  for (const tab of tabs) {
    const active = tab.getAttribute('aria-controls') === name;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
    if (active && focus) tab.focus();
  }
  if (name === 'reports') drawCharts();
  clearTimeout(monitorTimer);
  if (name === 'live') refreshMonitor();
}
for (const tab of tabs) {
  tab.addEventListener('click', () => page(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(tab);
    const next = ({ ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 })[event.key];
    if (next === undefined) return;
    event.preventDefault();
    page(tabs[next].getAttribute('aria-controls'), true);
  });
}
for (const control of document.querySelectorAll('[data-page]')) {
  control.addEventListener('click', () => page(control.dataset.page, true));
}

function labelRow(title, detail, actions) {
  const row = element('div', undefined, 'list-row');
  const description = element('div');
  description.append(element('strong', title), element('small', detail));
  row.append(description, actions);
  return row;
}
function reportTitle(report) { return report.session ?? (report.baseline + ' → ' + report.candidate); }
function captureTitle(capture) {
  return capture.run?.participant ?? (capture.valid ? 'PresentMon capture' : 'Incomplete capture');
}
function fillSelect(control, first, values) {
  const previous = control.value;
  control.replaceChildren(new Option(first, ''));
  for (const [label, value] of values) control.add(new Option(label, value));
  if ([...control.options].some((entry) => entry.value === previous)) control.value = previous;
}
async function refresh(prefs = false) {
  cache = await request(route('state'));
  if (prefs) {
    $('collector').value = cache.settings.collector;
    $('default-warmup').value = $('warmup').value = cache.settings.warmup;
    $('default-duration').value = $('duration').value = cache.settings.duration;
  }

  const reports = $('recent-reports');
  reports.replaceChildren();
  for (const report of cache.reports.slice(0, 4)) {
    reports.append(labelRow(reportTitle(report), report.dataKind + ' · ' + (report.session ? report.groups + ' groups' : report.pairs + ' pairs') + ' · ' + time(report.createdAt),
      button('View', () => openReport(report.id))));
  }
  if (!reports.children.length) reports.append(element('p', 'No comparisons yet. Open the synthetic example to try the report.', 'empty'));
  fillSelect($('report-select'), 'Choose a report', cache.reports.map((record) => [
    reportTitle(record) + ' · ' + record.dataKind + ' · ' + time(record.createdAt), record.id,
  ]));
  fillSelect($('monitor-capture'), 'Choose a saved capture', cache.captures.filter(capture => capture.valid).map(capture => [
    captureTitle(capture) + ' · ' + capture.dataKind + ' · ' + time(capture.createdAt), capture.id,
  ]));
  const history = $('session-history');
  history.replaceChildren();
  for (const report of cache.reports.filter(record => record.session)) {
    history.append(labelRow(report.session, report.dataKind + ' · ' + report.groups + ' groups · ' + time(report.createdAt),
      button('View', () => openReport(report.id))));
  }
  if (!history.children.length) history.append(element('p', 'Saved sessions will appear here.', 'empty'));

  const captures = $('recent-captures');
  const bench = $('bench-captures');
  captures.replaceChildren();
  bench.replaceChildren();
  for (const record of cache.captures) {
    const title = captureTitle(record);
    const detail = (record.dataKind === 'synthetic' ? 'Synthetic · ' : '')
      + (record.run?.ready ? 'Comparison ready · ' : '') + time(record.createdAt);
    if (captures.children.length < 4) captures.append(labelRow(title, detail, button('View', () => page('benchmark', true))));
    const actions = element('div', undefined, 'actions');
    if (record.valid && !record.run) actions.append(button('Declare conditions', () => openCapture(record.id)));
    if (record.run?.ready) actions.append(button('Compare', () => page('compare', true)));
    if (cache.active?.id !== record.id) actions.append(button('Remove', async () => {
      if (!window.confirm('Remove this local capture and its run conditions?')) return;
      await request(route('remove-capture'), { id: record.id });
      if (selectedCapture === record.id) { selectedCapture = undefined; $('import-panel').hidden = true; }
      await refresh();
    }, 'quiet'));
    bench.append(labelRow(title, detail, actions));
  }
  if (!captures.children.length) captures.append(element('p', 'No game recordings have been saved on this computer.', 'empty'));
  if (!bench.children.length) bench.append(element('p', 'A successful capture will appear here.', 'empty'));
  for (const side of ['baseline', 'candidate']) {
    fillSelect($(side + '-local'), 'Choose a saved run', cache.captures.filter((entry) => entry.run?.ready).map((entry) => [
      captureTitle(entry) + ' · ' + entry.dataKind + ' · ' + time(entry.createdAt), entry.id,
    ]));
    runs[side] = runs[side].filter((entry) => !entry.input.id || cache.captures.some((item) => item.id === entry.input.id));
    showRuns(side);
  }
}

$('sample').onclick = () => perform(async () => {
  const record = await request(route('synthetic'), {});
  await refresh();
  await openReport(record.id, record);
}, $('sample'));

$('refresh-processes').onclick = () => perform(async () => {
  const target = $('target').value;
  const result = await request(route('processes'), { target });
  if (target !== $('target').value) return;
  targetSelections = new Map(result.map(item => [String(item.pid), item.selection]));
  fillSelect($('pid'), 'Choose a running process', result.map(({ pid, executable, evidence }) => [
    executable + ' · PID ' + pid + ' · ' + evidence, String(pid),
  ]));
  show('notice', result.length ? 'Choose the process you want to measure.' : 'No suitable process was found.');
}, $('refresh-processes'));
$('target').onchange = () => {
  targetSelections.clear();
  fillSelect($('pid'), 'Choose a running process', []);
  $('refresh-processes').textContent = $('target').value === 'minecraft' ? 'Find Minecraft processes' : 'Find running applications';
};

function updateJob(job) {
  $('job-panel').hidden = !job;
  if (!job) return;
  const text = (job.dataKind === 'synthetic' ? 'Synthetic preview: ' : '') + ({
    checking: 'Checking the collector and target process…', warmup: 'Warm-up in progress',
    recording: 'Recording presentation intervals', finishing: 'Waiting for the collector and validating CSV',
    cancelling: 'Cancelling the isolated recording…', complete: 'Capture saved. Declare its test conditions below.',
    failed: 'Capture failed.', cancelled: 'Recording cancelled.',
  }[job.phase]);
  if ($('job-label').textContent !== text) $('job-label').textContent = text;
  $('capture-progress').max = job.warmup + job.duration;
  $('capture-progress').value = job.phase === 'complete' ? job.warmup + job.duration : job.elapsedSeconds;
  const done = ['complete', 'failed', 'cancelled'].includes(job.phase);
  $('record').disabled = !done || !captureAllowed();
  $('simulate').disabled = !done;
  $('cancel-capture').disabled = done || job.phase === 'cancelling';
}
async function poll(id) {
  try {
    const { job } = await request(forId('job', id));
    if (recordingId !== id) return;
    if (!job) throw Error('Recording status is no longer available.');
    updateJob(job);
    if (['complete', 'failed', 'cancelled'].includes(job.phase)) {
      recordingId = null;
      if (job.error) show('error', job.error);
      await refresh();
    } else timer = setTimeout(() => poll(id), 700);
  } catch (error) {
    recordingId = null;
    $('record').disabled = !captureAllowed();
    $('simulate').disabled = false;
    $('cancel-capture').disabled = true;
    show('error', error.message);
  }
}
async function record(synthetic) {
  $('record').disabled = true;
  $('simulate').disabled = true;
  let job;
  try {
    job = await request(route(synthetic ? 'simulate' : 'capture'), synthetic ? {} : {
      pid: $('pid').value, warmup: $('warmup').value, duration: $('duration').value, confirm: $('confirm-capture').checked,
      target: $('target').value, selection: targetSelections.get($('pid').value),
    });
  } catch (error) {
    $('record').disabled = !captureAllowed();
    $('simulate').disabled = false;
    throw error;
  }
    $('confirm-capture').checked = false;
    updateJob(job);
    clearTimeout(timer);
    recordingId = job.id;
    await poll(job.id);
}
$('capture-form').onsubmit = (event) => {
  event.preventDefault();
  perform(() => record(false));
};
$('simulate').onclick = () => perform(() => record(true));
$('cancel-capture').onclick = () => perform(async () => updateJob(await request(route('cancel'), {})));

async function openCapture(id) {
  const info = await request(forId('capture-info', id));
  selectedCapture = id;
  const type = info.observed.processEvidence === 'windows-process' ? 'application' : 'minecraft';
  for (const label of document.querySelectorAll('[data-workload]')) {
    label.hidden = label.dataset.workload !== type;
    label.querySelector('input').disabled = label.hidden;
  }
  $('observations').textContent = (info.dataKind === 'synthetic' ? 'Synthetic fixture: PresentMon ' : 'Observed: PresentMon ') + info.observed.collectorVersion
    + ', PID ' + info.observed.processId + '. Collector request: ' + info.requested.durationSeconds
    + ' s recording after ' + info.requested.delaySeconds + ' s delay. Declare the setup you used below.';
  fillSelect($('stream'), 'Choose a gameplay swap chain', info.streams.map((stream) => [
    stream.swapchain + ' · ' + stream.samples + ' intervals · ' + number(stream.measuredMs / 1000) + ' s', stream.swapchain,
  ]));
  $('import-panel').hidden = false;
  $('stream').focus();
}
$('conditions-form').onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    const conditions = Object.fromEntries(new FormData(event.target));
    conditions.vsync = conditions.vsync === 'on';
    const result = await request(route('import'), { id: selectedCapture, swapchain: $('stream').value, conditions });
    $('import-panel').hidden = true;
    selectedCapture = undefined;
    show('notice', result.ready ? 'Run saved and ready to compare.' : 'Run saved. The chosen stream does not meet comparison coverage.');
    await refresh();
  }, event.submitter);
};

function showRuns(side) {
  const list = $(side + '-list');
  list.replaceChildren();
  const group = runs[side];
  group.forEach((record, index) => {
    const row = element('li');
    const controls = element('div', undefined, 'actions');
    const move = (distance) => {
      const target = index + distance;
      [group[target], group[index]] = [group[index], group[target]];
      showRuns(side);
    };
    const up = button('Up', () => move(-1));
    const down = button('Down', () => move(1));
    up.disabled = index === 0;
    down.disabled = index === group.length - 1;
    controls.append(up, down, button('Remove', () => { group.splice(index, 1); showRuns(side); }, 'quiet'));
    row.append(element('span', record.label), controls);
    list.append(row);
  });
}
function addRun(side, input, label) {
  if (runs[side].length >= 100) throw Error('A comparison group supports up to 100 runs.');
  runs[side].push({ input, label });
}
for (const side of ['baseline', 'candidate']) {
  const addLocal = document.querySelector('[data-add=' + side + ']');
  addLocal.onclick = () => perform(() => {
    const id = $(side + '-local').value;
    if (!id) throw Error('Choose a local run first.');
    if (runs[side].some((record) => record.input.id === id)) throw Error('This run is already in the group.');
    const record = cache.captures.find((capture) => capture.id === id);
    addRun(side, { id }, captureTitle(record));
    showRuns(side);
  });
  $(side + '-files').onchange = (event) => perform(async () => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length + runs[side].length > 100) throw Error('A comparison group supports up to 100 runs.');
    const loaded = [];
    for (const file of files) {
      if (file.size > 65536) throw Error('Each run JSON must be at most 64 KiB.');
      let run;
      try { run = JSON.parse(await file.text()); } catch { throw Error('An added file is not valid JSON.'); }
      if (run?.type !== 'rezeal-performance-run') throw Error('Add imported run JSON files. Series and gate reports cannot be used as inputs.');
      loaded.push({ run, label: run.conditions?.participant ?? file.name });
    }
    for (const item of loaded) addRun(side, { run: item.run }, item.label);
    showRuns(side);
  });
}
$('compare-form').onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    const record = await request(route('compare'), {
      dataKind: $('data-kind').value,
      baseline: runs.baseline.map(({ input }) => input), candidate: runs.candidate.map(({ input }) => input),
    });
    await refresh();
    await openReport(record.id, record);
  }, event.submitter);
};

function renderSessionPlan() {
  const list = $('session-groups');
  list.replaceChildren();
  $('session-plan').textContent = sessionPlan
    ? sessionPlan.baseline.length + ' baseline runs in pair order · ' + sessionPlan.dataKind
    : 'Queue candidate runs from Compare to start a session.';
  const synthetic = sessionPlan?.dataKind === 'synthetic';
  $('synthetic-gate-option').hidden = !synthetic;
  $('session-profile').disabled = synthetic;
  $('session-telemetry').disabled = synthetic;
  if (!synthetic) $('synthetic-gate').checked = false;
  for (const [index, group] of (sessionPlan?.candidates ?? []).entries()) {
    const row = element('li');
    row.append(element('span', group.name + ' · ' + group.runs.length + ' runs'),
      button('Remove', () => {
        sessionPlan.candidates.splice(index, 1);
        if (!sessionPlan.candidates.length) sessionPlan = undefined;
        renderSessionPlan();
      }, 'quiet'));
    list.append(row);
  }
}

$('stage-group').onclick = () => perform(() => {
  if (!runs.baseline.length || runs.baseline.length !== runs.candidate.length || runs.baseline.length > 30) {
    throw Error('Queue 1–30 ordered baseline runs and the same number of candidate runs.');
  }
  const dataKind = $('data-kind').value;
  if (!dataKind) throw Error('Choose the data origin first.');
  const baseline = runs.baseline.map(({ input }) => input);
  if (sessionPlan && (sessionPlan.dataKind !== dataKind
      || JSON.stringify(sessionPlan.baseline) !== JSON.stringify(baseline))) {
    throw Error('Remove the queued groups before changing the baseline or data origin.');
  }
  sessionPlan ??= { baseline, dataKind, candidates: [] };
  if (sessionPlan.candidates.length >= 5) throw Error('A session supports up to five candidate groups.');
  const group = runs.candidate;
  const label = group[0].input.run?.conditions?.participant
    ?? cache.captures.find(capture => capture.id === group[0].input.id)?.run?.participant ?? 'Candidate';
  const suffix = Array.from({ length: 6 }, (_, index) => index + 1)
    .find(number => !sessionPlan.candidates.some(item => item.name === label.slice(0, 44) + ' ' + number));
  sessionPlan.candidates.push({ name: label.slice(0, 44) + ' ' + suffix, runs: group.map(({ input }) => input) });
  runs.candidate = [];
  showRuns('candidate');
  renderSessionPlan();
  show('notice', 'Candidate queued. Add another group or evaluate the plan in Sessions.');
}, $('stage-group'));

$('session-form').onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    if (!sessionPlan?.candidates.length) throw Error('Queue at least one candidate group from Compare.');
    const record = await request(route('session'), {
      ...sessionPlan, name: $('session-name').value.trim(),
      policy: { minPairs: 3, allowSynthetic: sessionPlan.dataKind === 'synthetic' && $('synthetic-gate').checked, thresholds: {
        averageFps: { maxRegressionPct: Number($('gate-fps').value) }, p99Ms: { maxRegressionPct: Number($('gate-p99').value) },
      } },
      includeProfile: $('session-profile').checked, includeTelemetry: $('session-telemetry').checked,
    });
    sessionPlan = undefined;
    renderSessionPlan();
    await refresh();
    await openReport(record.id, record);
  }, event.submitter);
};
$('sample-session').onclick = () => perform(async () => {
  const record = await request(route('sample-session'), {});
  await refresh();
  await openReport(record.id, record);
}, $('sample-session'));

const metrics = {
  averageFps: 'Average FPS', low1Fps: '1% low FPS', low01Fps: '0.1% low FPS',
  p50Ms: 'p50 frametime (ms)', p95Ms: 'p95 frametime (ms)', p99Ms: 'p99 frametime (ms)',
  stuttersOver50MsPerMinute: 'Stutters over 50 ms / min', stuttersOver100MsPerMinute: 'Stutters over 100 ms / min',
};

const bytesInGiB = value => Number.isFinite(value) ? number(value / 1073741824) + ' GiB' : '—';
function metricCards(container, entries) {
  container.replaceChildren(...entries.map(([label, value]) => {
    const card = element('div', undefined, 'metric-cell');
    card.append(element('small', label), element('strong', value));
    return card;
  }));
}
function chartLine(canvas, values, maximum) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = '#423350';
  ctx.lineWidth = 1;
  for (const row of [0.25, 0.5, 0.75]) {
    ctx.beginPath(); ctx.moveTo(0, height * row); ctx.lineTo(width, height * row); ctx.stroke();
  }
  if (values.length < 2) return;
  ctx.strokeStyle = '#80dfc0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  let joined = false;
  for (const [index, value] of values.entries()) {
    if (!Number.isFinite(value)) { joined = false; continue; }
    const x = index / (values.length - 1) * width;
    const y = height - Math.min(1, value / maximum) * (height - 6) - 3;
    if (joined) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    joined = true;
  }
  ctx.stroke();
}
const submissionScope = 'Submission FPS counts frames submitted by the application. Displayed FPS is unavailable in Studio.';
function metricLabel(key, collectorId) {
  const label = metrics[key] ?? key;
  return collectorId === 'presentmon-v1' ? label.replace(/ FPS$/, ' submission FPS') : label;
}
function frameCards(id, frames, extra = [], collectorId) {
  metricCards($(id), [...extra, ...['averageFps', 'low1Fps', 'low01Fps'].map(key => [metricLabel(key, collectorId), number(frames[key])]), ...['p50', 'p95', 'p99'].map(key => [key + ' ms', number(frames[key + 'Ms'])]),
    ['Stutters >50 ms/min', number(frames.stuttersOver50Ms * 60000 / frames.measuredMs)],
    ['Coverage', number(frames.measuredMs / 1000) + ' s'], ['Intervals', number(frames.samples)]]);
}
async function refreshMonitor() {
  if (currentPage !== 'live' || document.hidden || monitorPending) return;
  monitorPending = true;
  try {
    const { telemetry, preview, capture, frameSource } = await request(route('monitor'));
    if (currentPage !== 'live') return;
    const host = telemetry.latest;
    metricCards($('host-metrics'), [
      ['Host CPU %', number(host.hostCpuPct)], ['Host RAM used', bytesInGiB(host.hostRamBytes)],
      ['Studio CPU % of one core', number(host.studioCpuPct)], ['Studio RSS', bytesInGiB(host.studioRssBytes)],
    ]);
    chartLine($('host-chart'), telemetry.history.map(value => value.hostCpuPct), 100);
    $('host-scope').textContent = 'Node host and process counters · sampled at most once per second. Unavailable: ' + telemetry.unavailable.join(', ') + '.';
    if (preview) {
      $('preview-state').textContent = (preview.complete ? 'Synthetic preview complete' : 'Synthetic preview running')
        + ' · ' + number(preview.elapsedSeconds) + ' s · ' + preview.samples + ' generated intervals. Metrics use a rolling window.';
      frameCards('preview-metrics', preview.window, [['Instant FPS', number(preview.instantFps)], ['Latest ms', number(preview.frametimeMs)]]);
      chartLine($('preview-chart'), preview.recent, Math.max(50, ...preview.recent));
    } else {
      $('preview-state').textContent = capture ? frameSource : 'Demonstration frames run independently of the collector.';
      $('preview-metrics').replaceChildren();
      chartLine($('preview-chart'), [], 50);
    }
  } catch (error) {
    if (currentPage === 'live') show('error', error.message);
  } finally {
    monitorPending = false;
    clearTimeout(monitorTimer);
    if (currentPage === 'live' && !document.hidden) monitorTimer = setTimeout(refreshMonitor, 1000);
  }
}
document.addEventListener('visibilitychange', () => {
  clearTimeout(monitorTimer);
  refreshMonitor();
});
for (const [id, start] of [['start-preview', true], ['stop-preview', false]]) {
  $(id).onclick = () => perform(async () => {
    await request(route('preview'), { start });
    await refreshMonitor();
  }, $(id));
}
$('monitor-capture').onchange = () => perform(async () => {
  const id = $('monitor-capture').value;
  monitorCaptureInfo = undefined;
  $('monitor-frames').replaceChildren();
  $('monitor-source').textContent = '';
  fillSelect($('monitor-stream'), 'Choose a stream', []);
  if (!id) return;
  const info = await request(forId('capture-info', id));
  if ($('monitor-capture').value !== id) return;
  monitorCaptureInfo = id;
  fillSelect($('monitor-stream'), 'Choose a stream', info.streams.map(stream => [
    stream.swapchain + ' · ' + stream.samples + ' intervals', stream.swapchain,
  ]));
}, $('monitor-capture'));
$('monitor-review').onclick = () => perform(async () => {
  if (!monitorCaptureInfo || !$('monitor-stream').value) throw Error('Select a capture and its actual rendering stream.');
  const result = await request(forId('frame-summary', monitorCaptureInfo) + '&stream=' + encodeURIComponent($('monitor-stream').value));
  $('monitor-source').textContent = (result.dataKind === 'synthetic' ? 'Synthetic capture' : 'Completed measured capture')
    + ' · ' + result.source + '. ' + submissionScope;
  frameCards('monitor-frames', result.frames, [], 'presentmon-v1');
}, $('monitor-review'));

$('load-profile').onclick = () => perform(async () => {
  const data = await request(route('profile'), {});
  const rows = [['Source', data.source], ['OS', [data.os.platform, data.os.release, data.os.arch].filter(Boolean).join(' ')],
    ['CPU', data.cpu.model ?? 'Unavailable'], ['Logical cores', data.cpu.logicalCores ?? 'Unavailable'], ['RAM', bytesInGiB(data.memoryBytes)]];
  if (data.video) {
    for (const video of data.video) rows.push(['GPU', video.model], ['Driver', video.driver ?? 'Unavailable'],
      ['Reported display mode', video.width && video.height ? video.width + ' × ' + video.height + (video.refreshHz ? ' · ' + video.refreshHz + ' Hz' : '') : 'Unavailable']);
  } else rows.push(['GPU and display mode', 'Unavailable']);
  $('profile-data').replaceChildren(...rows.flatMap(([label, value]) => [element('dt', label), element('dd', value)]));
}, $('load-profile'));
function table(headers, rows) {
  const wrap = element('div', undefined, 'table-scroll');
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = element('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const tbody = table.createTBody();
  for (const data of rows) {
    const row = tbody.insertRow();
    data.forEach((value, index) => {
      const cell = element(index === 0 ? 'th' : 'td', value);
      if (index === 0) cell.scope = 'row';
      row.append(cell);
    });
  }
  wrap.append(table);
  return wrap;
}
function chart(title, pairs, key) {
  const card = element('article', undefined, 'panel');
  const canvas = element('canvas', undefined, 'chart');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', title + '. Values are in the per-pair table.');
  card.append(element('h2', title), canvas, element('p', 'Matched pair order', 'chart-caption'));
  charts.push({ canvas, data: pairs.map(({ metrics }) => [metrics[key].a, metrics[key].b]) });
  return card;
}
function drawCharts() {
  for (const { canvas, data } of charts) {
    const width = canvas.clientWidth;
    if (!width) continue;
    const height = 215;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    const maximum = Math.max(...data.flat());
    if (!Number.isFinite(maximum) || maximum <= 0) continue;
    const plot = { left: 52, right: width - 12, top: 14, bottom: height - 18 };
    ctx.font = '12px system-ui';
    for (let tick = 0; tick <= 4; tick++) {
      const y = plot.bottom - (plot.bottom - plot.top) * tick / 4;
      ctx.fillStyle = '#cbbfd8'; ctx.fillText(number(maximum * (tick / 4)), 1, y + 4, 47);
      ctx.strokeStyle = '#473952'; ctx.beginPath(); ctx.moveTo(plot.left, y); ctx.lineTo(plot.right, y); ctx.stroke();
    }
    for (const [side, color] of ['#cfadff', '#8fe4c7'].entries()) {
      const points = data.map((pair, index) => [
        plot.left + (plot.right - plot.left) * (data.length === 1 ? 0.5 : index / (data.length - 1)),
        plot.bottom - (plot.bottom - plot.top) * (pair[side] / maximum),
      ]);
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2;
      ctx.setLineDash(side ? [5, 4] : []);
      ctx.beginPath();
      points.forEach(([x, y], index) => { if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.stroke(); ctx.setLineDash([]);
      for (const [x, y] of points) { ctx.beginPath(); ctx.arc(x, y, 3, 0, 2 * Math.PI); ctx.fill(); }
    }
  }
}
let frame;
window.addEventListener('resize', () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(drawCharts);
});

function clearReport() {
  reportRevision++;
  selectedReport = undefined;
  $('exports').hidden = true;
  $('report-content').replaceChildren();
  charts = [];
}

async function openReport(id, record) {
  clearReport();
  const revision = reportRevision;
  $('report-select').value = id;
  const loading = element('p', 'Loading report…', 'muted');
  loading.setAttribute('role', 'status');
  $('report-content').append(loading);
  try {
    const report = (record ?? await request(forId('report', id))).series;
    if (revision !== reportRevision) return;
    renderSavedReport(report);
    selectedReport = id;
    $('exports').hidden = false;
    page('reports', true);
  } catch (error) {
    if (revision !== reportRevision) return;
    clearReport();
    $('report-select').value = '';
    throw error;
  }
}

function renderSavedReport(report) {
  const content = $('report-content');
  content.replaceChildren();
  if (report.type === 'rezeal-performance-laboratory') {
    const summary = element('article', undefined, 'panel section-gap');
    summary.append(element('h2', report.name),
      element('p', (report.dataKind === 'synthetic' ? 'Synthetic session' : 'Measured inputs · operator declared')
        + ' · ' + report.plan.baselineRuns + ' baseline runs · ' + report.plan.candidateGroups + ' candidate groups', 'muted'));
    content.append(summary);
    for (const group of report.comparisons) {
      const panel = element('article', undefined, 'panel section-gap');
      const head = element('div', undefined, 'report-head');
      head.append(element('h2', group.label), element('strong', group.quality.status + ' · gate ' + group.gate.status, 'status'));
      panel.append(head);
      const reasons = element('ul');
      for (const reason of group.quality.reasons) reasons.append(element('li', reason));
      panel.append(reasons);
      if (group.gate.reason) panel.append(element('p', group.gate.reason, 'muted'));
      if (group.gate.metrics?.length) {
        panel.append(table(['Gate metric', 'Allowed loss', 'Observed loss', 'Outcome'], group.gate.metrics.map(rule => [
          metricLabel(rule.metric, group.series?.collector.id), number(rule.limit) + (rule.unit === 'percent' ? '%' : ''),
          Number.isFinite(rule.medianRegression) ? number(rule.medianRegression) + (rule.unit === 'percent' ? '%' : '') : '—',
          rule.reason ? rule.status + ' · ' + rule.reason
            : rule.status === 'inconclusive' ? 'inconclusive · ' + rule.votesOverLimit + ' of ' + rule.votesNeeded + ' required votes. Collect more matched pairs.' : rule.status,
        ])));
      }
      if (group.series) {
        const s = group.series;
        if (s.collector.id === 'presentmon-v1') panel.append(element('p',
          submissionScope, 'muted'));
        panel.append(table(['Metric', 'Baseline median', 'Candidate median', 'Paired median %'],
          Object.keys(metrics).map(key => [metricLabel(key, s.collector.id), number(s.summary[key]?.a.median),
            number(s.summary[key]?.b.median), s.percentChanges?.[key] ? number(s.percentChanges[key].median) + '%' : '—'])));
        const plots = element('div', undefined, 'split section-gap');
        plots.append(chart(metricLabel('averageFps', s.collector.id) + ' by pair', s.pairs, 'averageFps'), chart('p99 frametime by pair', s.pairs, 'p99Ms'));
        panel.append(plots);
      }
      content.append(panel);
    }
    return;
  }
  const summary = element('article', undefined, 'panel section-gap');
  const head = element('div', undefined, 'report-head');
  head.append(element('h2', report.baselineLabel + ' → ' + report.candidateLabel),
    element('strong', report.dataKind === 'synthetic' ? 'Synthetic example' : 'Measured inputs · operator declared', 'status'));
  const condition = report.conditions;
  summary.append(head, element('p', report.pairs.length + ' matched pairs · ' + (condition.application
    ?? ('Minecraft ' + condition.minecraft + ' · Java ' + condition.javaMajor)) + ' · ' + condition.resolution.join(' × '), 'muted'));
  if (report.collector.id === 'presentmon-v1') summary.append(element('p',
    submissionScope, 'muted'));
  const metricTable = table(['Metric', 'Baseline', 'Candidate', 'Paired median Δ', 'Paired Δ MAD', 'Paired median %'],
    Object.keys(metrics).map(key => {
      const data = report.summary[key];
      const pct = report.percentChanges?.[key]?.median;
      return [metricLabel(key, report.collector.id), number(data?.a.median), number(data?.b.median), number(data?.difference.median),
        number(data?.difference.mad), Number.isFinite(pct) ? number(pct) + '%' : '—'];
    }));
  content.append(summary);

  const plots = element('div', undefined, 'split section-gap');
  plots.append(chart(metricLabel('averageFps', report.collector.id) + ' by pair', report.pairs, 'averageFps'), chart('p99 frametime by pair', report.pairs, 'p99Ms'));
  const legend = element('p', undefined, 'chart-caption');
  legend.append(element('span', 'Baseline · solid', 'legend-a'), document.createTextNode(' / '), element('span', 'Candidate · dashed', 'legend-b'));
  content.append(plots, legend);
  const details = element('article', undefined, 'panel section-gap');
  const fps = report.collector.id === 'presentmon-v1' ? ' submission FPS' : ' FPS';
  details.append(element('h2', 'Metric summary'), metricTable, element('h2', 'Per-pair results', 'section-gap'),
    table(['Pair', 'Baseline' + fps, 'Candidate' + fps, 'Baseline p99 (ms)', 'Candidate p99 (ms)'],
    report.pairs.map(({ pair, metrics: values }) => [pair, number(values.averageFps.a), number(values.averageFps.b), number(values.p99Ms.a), number(values.p99Ms.b)])));
  const quality = element('article', undefined, 'panel section-gap');
  quality.append(element('h2', 'Measurement quality'));
  const warnings = element('ul');
  for (const warning of report.warnings) warnings.append(element('li', warning));
  quality.append(warnings);
  if (report.coverage) quality.append(element('p', 'At least ' + report.coverage.minFrames + ' intervals per run. Duration range: '
    + number(report.coverage.minSeconds) + '–' + number(report.coverage.maxSeconds) + ' s.', 'muted'));
  content.append(details, quality);
}

$('report-select').onchange = () => perform(async () => {
  if ($('report-select').value) await openReport($('report-select').value);
  else clearReport();
});
for (const control of document.querySelectorAll('[data-export]')) {
  control.onclick = () => perform(async () => {
    if (!selectedReport) return;
    const id = selectedReport;
    const format = control.dataset.export;
    const response = await request(forId('export', id) + '&format=' + encodeURIComponent(format), undefined, true);
    const url = URL.createObjectURL(await response.blob());
    const link = element('a');
    link.href = url;
    link.download = 'rezeal-benchmark-' + id + '.' + ({ json: 'json', markdown: 'md', html: 'html' })[format];
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, control);
}
$('remove-report').onclick = () => perform(async () => {
  if (!selectedReport || !window.confirm('Remove this local report?')) return;
  const id = selectedReport;
  await request(route('remove-report'), { id });
  if ($('report-select').value === id) clearReport();
  await refresh();
});

$('settings-form').onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    await request(route('settings'), { collector: $('collector').value, warmup: $('default-warmup').value, duration: $('default-duration').value });
    await refresh(true);
    show('notice', 'Preferences saved locally.');
  }, event.submitter);
};
$('check-collector').onclick = () => perform(async () => {
  $('collector-status').textContent = '';
  const result = await request(route('collector'), {});
  $('collector-status').textContent = 'PresentMon Console ' + result.version + ' supports the required capture flags. ETW permissions are checked when you start a recording.';
}, $('check-collector'));

perform(async () => {
  await refresh(true);
  if (cache.platform !== 'win32') {
    $('refresh-processes').disabled = true;
    $('record').disabled = true;
    $('check-collector').disabled = true;
  }
  if (cache.active) {
    recordingId = cache.active.id;
    updateJob(cache.active);
    await poll(recordingId);
  }
});
