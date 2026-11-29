#!/usr/bin/env node
'use strict';
// Analysis is offline. Capture is an explicit CLI operation.
const fs=require('node:fs'),crypto=require('node:crypto');
const { dirname, resolve } = require('node:path');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const LIMIT=32*1024*1024,MAX_ROWS=300000,MAX_COLUMNS=128,MAX_CELLS=8000000;
function need(ok,message){if(!ok)throw Error(message);}
function fields(value,required,optional=[]){need(value&&typeof value==='object'&&!Array.isArray(value)&&required.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>required.includes(k)||optional.includes(k)),'Invalid report fields');}
function read(file,max=LIMIT){const s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size<=max,'Input must be a bounded regular file');return fs.readFileSync(file);}
function csv(text){
 const rows=[];let row=[],field='',quoted=false,closed=false,cells=0;
 function append(){need(row.length<MAX_COLUMNS,'CSV column limit');row.push(field);}
 function finish(){
  cells+=row.length;need(cells<=MAX_CELLS,'CSV cell limit');
  if(row.some(v=>v!==''))rows.push(row);
  row=[];need(rows.length<=MAX_ROWS,'CSV row limit');
 }
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
  if(c==='"'){need(!field&&!closed,'Malformed CSV quote');quoted=true;continue;}
  if(c===','||c==='\n'||c==='\r'){append();field='';closed=false;if(c!==','){if(c==='\r'&&text[i+1]==='\n')i++;finish();}continue;}
  need(!closed,'Data after closing CSV quote');field+=c;
 }
 need(!quoted,'Unclosed CSV quote');if(field||row.length){append();finish();}need(rows.length>=2&&rows.length<=MAX_ROWS,'No samples or row limit');return rows;
}
const FIELDS=['participant','minecraft','javaMajor','hardwareSha256','worldSha256','settingsSha256','buildSha256','replaySha256','resolution','renderDistance','simulationDistance','fpsCap','vsync','warmupSeconds'];
const APPLICATION_FIELDS=['participant','application','scenarioSha256','hardwareSha256','settingsSha256','buildSha256','replaySha256','resolution','fpsCap','vsync','warmupSeconds'];
const PARTICIPANT = /^[a-zA-Z0-9][a-zA-Z0-9 _.()+-]{0,47}$/;
const MINECRAFT = /^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,47}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const COLLECTOR_VERSION = /^[0-9]{1,6}\.[0-9]{1,6}(?:\.[0-9]{1,6})?$/;
const FRAME_BOUNDS = Object.freeze([5, 8.33, 16.67, 25, 33.33, 50, 100]);

function conditions(c){
 const application=c!=null&&Object.hasOwn(c,'application');
 const keys=application?APPLICATION_FIELDS:FIELDS;
 fields(c,keys);
 need(typeof c.participant==='string'&&c.participant===c.participant.trim()&&PARTICIPANT.test(c.participant),'Invalid participant label');
 if(application){
  need(typeof c.application==='string'&&c.application===c.application.trim()&&PARTICIPANT.test(c.application),'Invalid application label');
 }else{
  need(typeof c.minecraft==='string'&&MINECRAFT.test(c.minecraft)&&!/[\r\n]/.test(c.minecraft),'Invalid Minecraft version label');
  need(Number.isSafeInteger(c.javaMajor)&&c.javaMajor>=1&&c.javaMajor<=999,'Invalid Java major version');
  for(const k of ['renderDistance','simulationDistance'])need(Number.isSafeInteger(c[k])&&c[k]>=2&&c[k]<=64,'Invalid distance');
 }
 for(const k of ['hardwareSha256',application?'scenarioSha256':'worldSha256','settingsSha256','buildSha256','replaySha256'])need(typeof c[k]==='string'&&c[k].length===64&&DIGEST.test(c[k]),'Invalid non-identifying fingerprint: '+k);
 need(Array.isArray(c.resolution)&&c.resolution.length===2&&c.resolution.every(n=>Number.isSafeInteger(n)&&n>=320&&n<=16384),'Invalid resolution');
 need(Number.isSafeInteger(c.fpsCap)&&c.fpsCap>=0&&c.fpsCap<=2000&&typeof c.vsync==='boolean','Invalid frame limit');
 need(Number.isFinite(c.warmupSeconds)&&c.warmupSeconds>=60&&c.warmupSeconds<=3600,'At least 60 seconds warmup required');return structuredClone(c);
}
function meanFps(samples, measuredMs) {
 return 1000 * samples / measuredMs;
}

function validateMeanFps({ averageFps, samples, measuredMs }) {
 const expectedFps = meanFps(samples, measuredMs);
 const absoluteDifference = Math.abs(averageFps - expectedFps);
 // A fixed absolute floor would allow arbitrary relative error at very low FPS.
 const tolerance = Math.min(averageFps, expectedFps) * 1e-6;
 if (Number.isFinite(expectedFps) && expectedFps > 0 && absoluteDifference <= tolerance) return;
 const diagnostics = { averageFps, samples, measuredMs, expectedFps, absoluteDifference, tolerance };
 const values = Object.entries(diagnostics).map(([key, value]) => key + '=' + value);
 throw Error('Mean FPS is inconsistent with sample coverage (' + values.join(', ') + ')');
}

function stats(intervals){
 need(intervals.length>0&&intervals.every(n=>Number.isFinite(n)&&n>0),'Invalid frame intervals');
 const sorted=[...intervals].sort((a,b)=>a-b),sum=intervals.reduce((a,b)=>a+b,0),n=sorted.length,q=p=>sorted[Math.ceil(p*n)-1];
 need(Number.isFinite(sum)&&sum>0,'Invalid aggregate coverage');
 const averageFps=meanFps(n,sum);
 need(Number.isFinite(averageFps)&&averageFps>0,'Invalid aggregate frame rate');
 const lowFps = (fraction) => {
  if (n < Math.round(1 / fraction) || sum < 1000) return null;
  const count = Math.ceil(n * fraction);
  const tailSum = sorted.slice(-count).reduce((total, interval) => total + interval, 0);
  return 1000 / (tailSum / count);
 };
 const histogram = Array(FRAME_BOUNDS.length + 1).fill(0);
 let bucket = 0;
 for (const interval of sorted) {
  while (bucket < FRAME_BOUNDS.length && interval > FRAME_BOUNDS[bucket]) bucket++;
  histogram[bucket]++;
 }
 return {samples:n,measuredMs:sum,averageFps,low1Fps:lowFps(.01),low01Fps:lowFps(.001),p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),dropped:0,stuttersOver50Ms:histogram.at(-2)+histogram.at(-1),stuttersOver100Ms:histogram.at(-1),histogram};
}
function ready(r){return !!(r.conditions&&r.frames.samples>=3000&&r.frames.measuredMs>=30000&&Number.isFinite(r.frames.low1Fps)&&r.frames.low1Fps>0&&r.frames.dropped===0&&r.session.excludedGaps===0);}

function presentMonCsv(bytes) {
 need(Buffer.isBuffer(bytes)&&bytes.length<=LIMIT,'Input must be a CSV Buffer of at most 32 MiB');
 const rows=csv(bytes.toString('utf8').replace(/^\uFEFF/,''));
 const header=rows.shift().map(name=>name.toLowerCase());
 need(new Set(header).size===header.length,'Duplicate CSV column');
 const indices=['ProcessID','SwapChainAddress','msBetweenPresents'].map(k=>{
  const i=header.indexOf(k.toLowerCase());
  need(i>=0,'Use PresentMon --v1_metrics; missing '+k);
  return i;
 });
 return { rows, width: header.length, indices };
}

function presentMonStreams(bytes, processId) {
 const { rows, width, indices: [pidColumn, chainColumn] } = presentMonCsv(bytes);
 const streams = new Map();
 for (const row of rows) {
  need(row.length===width,'CSV column count changed');
  if (row[pidColumn] !== String(processId)) continue;
  const chain = row[chainColumn].toLowerCase();
  if (/^0x[0-9a-f]+$/.test(chain)) streams.set(chain, (streams.get(chain) ?? 0) + 1);
 }
 return Array.from(streams, ([swapchain, rows]) => ({swapchain, rows}));
}

function frameInterval(raw, first) {
 const text = raw.trim();
 if (first && (/^[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?$/i.test(text) || text==='NA')) return null;
 const value = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
 if (!(Number.isFinite(value) && value>0)) throw Error('Invalid selected interval; capture rejected without discarding stutter');
 return value;
}

function captureCoverage(bytes, processId) {
 const { rows, width, indices: [pidColumn, chainColumn, frameColumn] } = presentMonCsv(bytes);
 const streams = new Map();
 for (const row of rows) {
  need(row.length===width,'CSV column count changed');
  if (row[pidColumn]!==String(processId)) continue;
  const swapchain = row[chainColumn].toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(swapchain)) continue;
  if (!streams.has(swapchain)) {
   need(streams.size<256,'Too many streams in one capture');
   streams.set(swapchain, { swapchain, samples:0, measuredMs:0, visited:false, invalid:false });
  }
  const stream = streams.get(swapchain);
  if (stream.invalid) continue;
  try {
   const interval = frameInterval(row[frameColumn], !stream.visited);
   if (interval!==null) {
    stream.samples++;
    stream.measuredMs+=interval;
    if (!Number.isFinite(stream.measuredMs)) stream.invalid=true;
   }
  } catch {
   stream.invalid = true;
  }
  stream.visited = true;
 }
 return [...streams.values()]
  .filter(({invalid,samples})=>!invalid&&samples>0)
  .map(({swapchain,samples,measuredMs})=>({swapchain,samples,measuredMs}));
}

function readFrames(bytes, {processId,swapchain}) {
 need(Buffer.isBuffer(bytes)&&bytes.length<=LIMIT,'Input must be a CSV Buffer of at most 32 MiB');
 need(/^[1-9][0-9]*$/.test(String(processId))&&typeof swapchain==='string'&&/^0x[0-9a-f]+$/i.test(swapchain),'Select exactly one process and swapchain');
 const { rows, width, indices } = presentMonCsv(bytes);
 const intervals=[];let anchors=0,selected=0;
 for(const row of rows){need(row.length===width,'CSV column count changed');if(row[indices[0]]!==String(processId)||row[indices[1]].toLowerCase()!==swapchain.toLowerCase())continue;
  const interval = frameInterval(row[indices[2]], selected++===0);
  if (interval===null) anchors++;
  else intervals.push(interval);
 }
 need(intervals.length>0,'No intervals for selected process/swapchain');
 return { frames: stats(intervals), anchors };
}

function importPresentMon(bytes,{processId,swapchain,collectorVersion,runConditions,dataKind}){
 need(Buffer.isBuffer(bytes)&&bytes.length<=LIMIT,'Input must be a CSV Buffer of at most 32 MiB');
 need(typeof collectorVersion==='string'&&COLLECTOR_VERSION.test(collectorVersion)&&collectorVersion===collectorVersion.trim(),'Explicit PresentMon version required');
 const { frames, anchors } = readFrames(bytes, {processId,swapchain});
 const declared = conditions(runConditions);
 need(dataKind===undefined||['measured','synthetic'].includes(dataKind),'Invalid data kind');
 const client=declared.application?{application:declared.application,core:null,configSchema:null}:{minecraft:declared.minecraft,core:null,configSchema:null};
 const r={schema:1,type:'rezeal-performance-run',collector:{id:'presentmon-v1',version:collectorVersion,metric:'between-presents-ms',approximateQuantiles:false,maxBinRelativeWidth:0},client,frames,session:{wallMs:null,excludedGaps:0,stopReason:'EXTERNAL_CAPTURE',excludedInitialAnchor:anchors},cpu:null,heapAtExport:null,worldLoadMs:null,conditions:declared,comparisonReady:false,inputSha256:sha(bytes)};
 if(dataKind!==undefined)r.dataKind=dataKind;
 r.comparisonReady=ready(r);return r;
}
function validate(r){
 fields(r,['schema','type','collector','client','frames','session','cpu','heapAtExport','worldLoadMs','conditions','comparisonReady'],['inputSha256','dataKind']);
 need(r?.schema===1&&r.type==='rezeal-performance-run','Unsupported run');
 const application=r.client!=null&&Object.hasOwn(r.client,'application');
 fields(r.client,[application?'application':'minecraft','core','configSchema']);
 if(application)need(typeof r.client.application==='string'&&PARTICIPANT.test(r.client.application)&&r.conditions!==null,'Invalid report application');
 else need(typeof r.client.minecraft==='string'&&MINECRAFT.test(r.client.minecraft)&&!/[\r\n]/.test(r.client.minecraft),'Invalid report Minecraft version');
 if(Object.hasOwn(r,'dataKind'))need(['measured','synthetic'].includes(r.dataKind),'Invalid data kind');
 need(typeof r.comparisonReady==='boolean','Invalid readiness marker');if(r.inputSha256!==undefined)need(typeof r.inputSha256==='string'&&r.inputSha256.length===64&&DIGEST.test(r.inputSha256),'Invalid capture fingerprint');
 fields(r.collector,['id','metric','approximateQuantiles','maxBinRelativeWidth'],['version']);
 need(['presentmon-v1','rezeal-render-loop'].includes(r.collector?.id),'Unsupported collector');
 if(r.collector.version!==undefined||r.collector.id==='presentmon-v1')need(typeof r.collector.version==='string'&&COLLECTOR_VERSION.test(r.collector.version)&&r.collector.version===r.collector.version.trim(),'Invalid collector version');
 need(r.collector.metric===(r.collector.id==='presentmon-v1'?'between-presents-ms':'frame-interval-ms'),'Collector metric mismatch');
 need(typeof r.collector.approximateQuantiles==='boolean'&&Number.isFinite(r.collector.maxBinRelativeWidth)&&r.collector.maxBinRelativeWidth>=0&&r.collector.maxBinRelativeWidth<=1&&(r.collector.approximateQuantiles?r.collector.maxBinRelativeWidth>0:r.collector.maxBinRelativeWidth===0),'Invalid quantile method');
 if(r.collector.id==='presentmon-v1')need(!r.collector.approximateQuantiles&&r.client.core===null&&r.client.configSchema===null,'Invalid external capture metadata');
 else need(r.client.minecraft==='1.21.1'&&r.client.core==='34.2.0'&&r.client.configSchema===20,'Unexpected Core metadata or Minecraft version');
 const f=r.frames;fields(f,['samples','measuredMs','averageFps','low1Fps','p50Ms','p95Ms','p99Ms','dropped','stuttersOver50Ms','stuttersOver100Ms'],['low01Fps','histogram']);need(Number.isSafeInteger(f.samples)&&f.samples>0&&Number.isFinite(f.measuredMs)&&f.measuredMs>0,'Invalid sample coverage');
 for(const k of ['averageFps','p50Ms','p95Ms','p99Ms'])need(Number.isFinite(f[k])&&f[k]>0,'Invalid '+k);
 need(f.low1Fps===null||(Number.isFinite(f.low1Fps)&&f.low1Fps>0),'Invalid 1% low');
 if(f.low01Fps!==undefined&&f.low01Fps!==null)need(Number.isFinite(f.low01Fps)&&f.low01Fps>0&&f.samples>=1000&&f.measuredMs>=1000&&f.low1Fps!==null&&f.low01Fps<=f.low1Fps*(1+1e-12),'Invalid 0.1% low');
 for(const k of ['dropped','stuttersOver50Ms','stuttersOver100Ms'])need(Number.isSafeInteger(f[k])&&f[k]>=0,'Invalid frame count');
 need(f.stuttersOver100Ms<=f.stuttersOver50Ms&&f.stuttersOver50Ms<=f.samples&&f.p50Ms<=f.p95Ms&&f.p95Ms<=f.p99Ms,'Inconsistent frame statistics');
 if(f.histogram!==undefined){
  const bins=f.histogram;
  need(Array.isArray(bins)&&bins.length===FRAME_BOUNDS.length+1&&[...bins].every(n=>Number.isSafeInteger(n)&&n>=0)
   &&bins.reduce((sum,n)=>sum+n,0)===f.samples&&bins.at(-1)===f.stuttersOver100Ms
   &&bins.at(-1)+bins.at(-2)===f.stuttersOver50Ms,'Invalid frametime histogram');
 }
 validateMeanFps(f);
 fields(r.session,['wallMs','excludedGaps','stopReason'],['excludedInitialAnchor']);need(Number.isSafeInteger(r.session.excludedGaps)&&r.session.excludedGaps>=0,'Invalid session');
 const nullable=n=>n===null||Number.isFinite(n)&&n>=0;
 need(nullable(r.worldLoadMs)&&nullable(r.session.wallMs)&&['MANUAL','CAPACITY','DURATION','WORLD_CHANGE','EXTERNAL_CAPTURE'].includes(r.session.stopReason),'Invalid session measurement');
 if(r.session.excludedInitialAnchor!==undefined)need([0,1].includes(r.session.excludedInitialAnchor),'Invalid initial anchor');
 if(r.heapAtExport!==null){const h=r.heapAtExport;fields(h,['usedBytes','committedBytes','scope']);need(Number.isSafeInteger(h.usedBytes)&&Number.isSafeInteger(h.committedBytes)&&h.usedBytes>=0&&h.committedBytes>=h.usedBytes&&h.committedBytes>0&&h.scope==='heap sample at export; not session peak or process resident memory','Invalid heap measurement');}
 if(r.cpu!==null){fields(r.cpu,['scope','tickSamples','tickMeanMs','tickMaxMs','hudSamples','hudMeanMs','hudMaxMs']);need(r.cpu.scope==='instrumented tick/HUD submission CPU time; not total process or GPU time','Invalid CPU scope');for(const k of ['tick','hud'])need(Number.isSafeInteger(r.cpu[k+'Samples'])&&r.cpu[k+'Samples']>=0&&nullable(r.cpu[k+'MeanMs'])&&nullable(r.cpu[k+'MaxMs']),'Invalid CPU measurement');}
 if(r.conditions!==null){const declared=conditions(r.conditions);const key=application?'application':'minecraft';need(r.client[key]===declared[key],'Report and conditions '+(application?'application labels':'Minecraft versions')+' differ');if(r.collector.id==='rezeal-render-loop')need(declared.javaMajor===21&&declared.participant==='rezeal','Core reports require Rezeal and Java 21');}return r;
}
function qualifyCore(r,c){
 validate(r);need(r.collector.id==='rezeal-render-loop'&&r.client?.core==='34.2.0'&&r.client?.configSchema===20,'Unexpected Core report');
 const result=structuredClone(r);result.conditions=conditions(c);validate(result);result.comparisonReady=ready(result);return result;
}
function compare(a,b){
 validate(a);validate(b);need(ready(a)&&ready(b),'Unqualified capture: conditions, uninterrupted >=30s and >=3000 frames required');
 need(!a.dataKind||!b.dataKind||a.dataKind===b.dataKind,'Different declared run provenance');
 for(const key of ['id','version','metric','approximateQuantiles','maxBinRelativeWidth'])need(a.collector[key]===b.collector[key],'Different collector/metric/version/quantile method; collect all participants with the same external collector');
 const keys=a.conditions.application?APPLICATION_FIELDS:FIELDS;
 need(Boolean(a.conditions.application)===Boolean(b.conditions.application),'Conditions differ: workload type');
 const mismatched=keys.filter(key=>key!=='participant'&&key!=='buildSha256'&&JSON.stringify(a.conditions[key])!==JSON.stringify(b.conditions[key]));
 need(mismatched.length===0,'Conditions differ: '+mismatched.join(', ')+'. Check both runs against the same benchmark protocol.');
 const metrics={};for(const key of ['averageFps','low1Fps','p95Ms','p99Ms'])metrics[key]={a:a.frames[key],b:b.frames[key],difference:b.frames[key]-a.frames[key]};
 for(const [name,key]of [['stuttersOver50MsPerMinute','stuttersOver50Ms'],['stuttersOver100MsPerMinute','stuttersOver100Ms']]){const x=a.frames[key]*60000/a.frames.measuredMs,y=b.frames[key]*60000/b.frames.measuredMs;metrics[name]={a:x,b:y,difference:y-x};}
 const dataKind=a.dataKind??b.dataKind;
 return {schema:1,type:'rezeal-performance-comparison',a:a.conditions.participant,b:b.conditions.participant,metrics,scope:'One matched pair only; repeat at least three alternating runs. No general superiority claim.',memory:'not measured: heap-at-export is not process peak',worldLoad:'not measured',...(dataKind?{dataKind}:{})};
}
function write(file,value){fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}

function readJsonFile(filename, limit, label) {
 let bytes;
 try { bytes = read(filename, limit); }
 catch { throw Error('Unable to read ' + label + ' as a bounded regular file.'); }
 try { return JSON.parse(bytes); }
 catch { throw Error('Invalid JSON in ' + label + '.'); }
}

function readSeriesManifest(filename) {
 const manifest = readJsonFile(filename, 65536, 'series manifest');
 fields(manifest, ['dataKind', 'pairs']);
 need(Array.isArray(manifest.pairs)&&manifest.pairs.length>=1&&manifest.pairs.length<=100, 'Expected 1 to 100 matched pairs');
 const folder = dirname(resolve(filename));
 const pairs = manifest.pairs.map((pair, index) => {
  try {
   fields(pair, ['baseline', 'candidate']);
   const load = (name, side) => {
    need(typeof name==='string'&&name.length>0&&name.length<=1024, 'Invalid run filename');
    return readJsonFile(resolve(folder, name), 65536, side + ' run');
   };
   return { baseline: load(pair.baseline, 'baseline'), candidate: load(pair.candidate, 'candidate') };
  } catch (error) { throw Error('Pair ' + (index + 1) + ': ' + error.message); }
 });
 return { dataKind: manifest.dataKind, pairs };
}

const COMMAND_OPTIONS = new Map([
 ['import-presentmon', ['--csv', '--process-id', '--swapchain', '--collector-version', '--conditions', '--out']],
 ['qualify-core', ['--report', '--conditions', '--out']],
 ['compare', ['--a', '--b', '--out']],
 ['compare-series', ['--manifest', '--format', '--out']],
 ['laboratory', ['--manifest', '--format', '--out']],
 ['verify-report', ['--report']],
 ['doctor', []],
 ['processes', []],
 ['capture', ['--pid', '--warmup', '--duration', '--out']],
 ['wizard', ['--out']],
 ['gate', ['--manifest', '--policy', '--out']],
 ['studio', []],
]);
const OPTIONAL_OPTIONS = new Map([
 ['doctor', ['--presentmon']], ['processes', ['--target']], ['capture', ['--presentmon','--target','--selection']], ['studio', ['--data', '--open']],
 ['import-presentmon', ['--data-kind']],
]);

function cli([command, ...args]) {
 if (!command || ((command === '--help' || command === '-h') && args.length === 0)) {
  const usage = Array.from(COMMAND_OPTIONS, ([name, options]) => [
   '  rezeal-performance', name, ...options.map(option => option + ' <value>'),
   ...(OPTIONAL_OPTIONS.get(name) ?? []).map(option => '[' + option + ' <value>]'),
  ].join(' '));
  return ['Usage:', ...usage].join('\n');
 }

 const expected = COMMAND_OPTIONS.get(command);
 need(expected, 'Unknown command. Use --help to list commands.');
 need(args.length % 2 === 0, 'Options need explicit values. Use --help for usage.');
 const o = Object.create(null);
 for (let index = 0; index < args.length; index += 2) {
  const option = args[index];
  need(expected.includes(option)||OPTIONAL_OPTIONS.get(command)?.includes(option), 'Unknown option for this command. Use --help for usage.');
  need(!Object.hasOwn(o, option), `Duplicate option: ${option}`);
  need(args[index + 1] !== '', `Missing value for ${option}`);
  o[option] = args[index + 1];
 }
 for (const option of expected) need(Object.hasOwn(o, option), `Missing required option: ${option}`);
 if (command === 'studio') return require('./studio/server.cjs').runStudio({dataDir:o['--data'],open:o['--open']});
 if (command === 'doctor') return JSON.stringify(require('./capture.cjs').detectConsole(o['--presentmon']), null, 2);
 if (command === 'processes') {
  const target=o['--target']??'minecraft';
  return JSON.stringify(require('./capture.cjs').listTargets(target, target === 'application'), null, 2);
 }
 if (command === 'capture') return require('./capture.cjs').capture({
  pid: o['--pid'], warmup: o['--warmup'], duration: o['--duration'], out: o['--out'], presentmon: o['--presentmon'], target:o['--target'], selection:o['--selection'],
 });
 if (command === 'wizard') return require('./wizard.cjs').terminalWizard(o['--out']);
 if (command === 'gate') {
  const { evaluateGate, EXIT_CODES } = require('./gate.cjs');
  const policy = readJsonFile(o['--policy'], 16384, 'gate policy');
  const result = evaluateGate(() => readSeriesManifest(o['--manifest']), policy);
  write(o['--out'], result);
  return { message: result.type + ': ' + result.status, exitCode: EXIT_CODES[result.status] };
 }
 if (command === 'compare-series') {
  const { compareSeries } = require('./series.cjs');
  const { renderReport } = require('./reports.cjs');
  const { pairs, dataKind } = readSeriesManifest(o['--manifest']);
  const result = compareSeries(pairs, { dataKind });
  fs.writeFileSync(o['--out'], renderReport(result, o['--format']), { flag: 'wx' });
  return result.type;
 }
 if (command === 'laboratory') {
  const { createSession, renderLabReport } = require('./laboratory.cjs');
  const manifest = readJsonFile(o['--manifest'], 65536, 'laboratory manifest');
  fields(manifest, ['name', 'dataKind', 'baseline', 'candidates'], ['policy']);
  const directory = dirname(resolve(o['--manifest']));
  const load = (group) => {
   need(Array.isArray(group)&&group.length<=30,'A session group supports up to 30 runs');
   return group.map(filename => {
    need(typeof filename==='string'&&filename.length>0&&filename.length<=1024,'Invalid run filename');
    return readJsonFile(resolve(directory, filename), 65536, 'session run');
   });
  };
  need(Array.isArray(manifest.candidates)&&manifest.candidates.length>=1&&manifest.candidates.length<=5,'Expected 1 to 5 candidate groups');
  const report = createSession({ ...manifest, baseline: load(manifest.baseline), candidates: manifest.candidates.map(group => {
   fields(group, ['name','runs']);
   return {name:group.name,runs:load(group.runs)};
  }) });
  fs.writeFileSync(o['--out'], renderLabReport(report, o['--format']), { flag: 'wx' });
  return report.type;
 }
 if (command === 'verify-report') {
  const report = readJsonFile(o['--report'], 4*1024*1024, 'laboratory report');
  need(require('./laboratory.cjs').verifyLabReport(report),'Laboratory report integrity check failed.');
  return 'Valid SHA-256 content checksum. This does not verify capture provenance.';
 }
 let result;if(command==='import-presentmon')result=importPresentMon(read(o['--csv']),{processId:o['--process-id'],swapchain:o['--swapchain'],collectorVersion:o['--collector-version'],runConditions:JSON.parse(read(o['--conditions'],16384)),dataKind:o['--data-kind']});
 else if(command==='qualify-core')result=qualifyCore(JSON.parse(read(o['--report'],16384)),JSON.parse(read(o['--conditions'],16384)));
 else result=compare(JSON.parse(read(o['--a'],65536)),JSON.parse(read(o['--b'],65536)));write(o['--out'],result);return result.type;
}
module.exports={csv,stats,conditions,importPresentMon,qualifyCore,validate,compare,cli,presentMonStreams,captureCoverage,readFrames,read,FRAME_BOUNDS};
if(require.main===module){
 (async () => {
  const result = await cli(process.argv.slice(2));
  if (typeof result === 'string') console.log(result);
  else {
   console.log(result.message);
   process.exitCode = result.exitCode;
  }
 })().catch(error => {
  console.error(error.message);
  process.exitCode=1;
 });
}
