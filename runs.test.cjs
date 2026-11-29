'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {csv,stats,conditions,importPresentMon,qualifyCore,compare,cli}=require('./runs.cjs');
const c=()=>({participant:'vanilla',minecraft:'1.21.1',javaMajor:21,hardwareSha256:'a'.repeat(64),worldSha256:'b'.repeat(64),settingsSha256:'c'.repeat(64),buildSha256:'d'.repeat(64),replaySha256:'e'.repeat(64),resolution:[1280,720],renderDistance:12,simulationDistance:8,fpsCap:0,vsync:false,warmupSeconds:60});
const bytes=()=>Buffer.from('Application,ProcessID,SwapChainAddress,MsBetweenPresents\r\n"java,w.exe",42,0xABC,0\r\n'+Array.from({length:3000},()=> 'java.exe,42,0xABC,10').join('\r\n')+'\r\njava.exe,999,0xABC,1000\r\njava.exe,42,0xDEF,1000\r\n');
const run=()=>importPresentMon(bytes(),{processId:42,swapchain:'0xabc',collectorVersion:'2.4.0',runConditions:c()});
test('explicit process/swapchain, quoted CSV, anchors, stats and nullable unmeasured metrics',()=>{const r=run();a.equal(r.frames.samples,3000);a.equal(r.frames.averageFps,100);a.equal(r.frames.low1Fps,100);a.equal(r.frames.p99Ms,10);a.equal(r.session.excludedInitialAnchor,1);a.equal(r.comparisonReady,true);a.equal(r.heapAtExport,null);a.equal(r.worldLoadMs,null);a.ok(!JSON.stringify(r).includes('java.exe'));});
test('stutter is retained and 1% low is mean of slowest intervals',()=>{const s=stats([...Array(99).fill(10),1000]);a.equal(s.low1Fps,1);a.equal(s.p99Ms,10);a.equal(s.stuttersOver100Ms,1);a.equal(stats([10]).low1Fps,null);});
test('mean FPS validation keeps relative precision for both normal and very low frame rates', () => {
 const normal = run();
 const rounded = structuredClone(normal);
 rounded.frames.averageFps += 0.00005;
 a.doesNotThrow(() => compare(normal, rounded));
 rounded.frames.averageFps += 0.0002;
 a.throws(() => compare(normal, rounded), /Mean FPS is inconsistent/);

 const intervals = Array(3000).fill('42,0xabc,1000000000000');
 const slow = importPresentMon(Buffer.from('ProcessID,SwapChainAddress,MsBetweenPresents\n' + intervals.join('\n')), {
  processId: 42, swapchain: '0xabc', collectorVersion: '2.4.0', runConditions: c(),
 });
 a.equal(slow.frames.measuredMs, 3e15);
 a.equal(slow.frames.averageFps, 1e-9);
 a.doesNotThrow(() => compare(slow, JSON.parse(JSON.stringify(slow))));
 const manipulated = structuredClone(slow);
 manipulated.frames.averageFps *= 2;
 a.throws(() => compare(slow, manipulated), /averageFps=2e-9, samples=3000, measuredMs=3000000000000000, expectedFps=1e-9, absoluteDifference=1e-9, tolerance=/);
});
test('malformed, missing, duplicate and invalid selected intervals fail closed',()=>{for(const s of ['a,b\n"broken','a,a\n1,2','ProcessID,SwapChainAddress,FPS\n42,0xabc,100','ProcessID,SwapChainAddress,MsBetweenPresents\n42,0xabc,10\n42,0xabc,0','ProcessID,SwapChainAddress,MsBetweenPresents\n42,0xabc,10\n42,0xabc,NaN','ProcessID,SwapChainAddress,MsBetweenPresents\n42,0xabc,'])a.throws(()=>importPresentMon(Buffer.from(s),{processId:42,swapchain:'0xabc',collectorVersion:'2.4.0',runConditions:c()}));a.throws(()=>csv('a,b\n"x"bad,2'));});
test('CSV rejects an overly wide row before materializing the rest of its fields', () => {
 const row = 'data' + ','.repeat(127);
 a.equal(csv('field\n' + row)[1].length, 128);
 for (const ending of ['', '\r\n']) {
  a.throws(() => csv('field\n' + row + ',' + ending), /CSV column limit/);
 }
});
test('CSV accepts the total cell limit and rejects one additional cell', () => {
 const columns = ','.repeat(127);
 // Empty rows count toward the limit without retaining millions of cells in this test.
 const atLimit = 'header' + columns + '\nvalue' + columns + '\n' + (columns + '\n').repeat(62498);
 a.equal(csv(atLimit).length, 2);
 a.throws(() => csv(atLimit + 'one extra cell'), /CSV cell limit/);
});
test('unmatched conditions, timing, collectors and insufficient coverage cannot be compared',()=>{const x=run(),y=run();y.conditions.participant='rezeal';a.equal(compare(x,y).metrics.averageFps.difference,0);y.conditions.resolution=[1600,900];a.throws(()=>compare(x,y),/resolution/);y.conditions=x.conditions;y.collector.version='2.3.0';a.throws(()=>compare(x,y),/collector/);y.collector=x.collector;y.session.excludedGaps=1;a.throws(()=>compare(x,y),/Unqualified/);y.session.excludedGaps=0;y.frames.samples=1;a.throws(()=>compare(x,y));});
test('condition privacy allowlist rejects identifiers and invented test setup',()=>{a.throws(()=>conditions({...c(),player:'private'}));a.throws(()=>conditions({...c(),worldSha256:'my world'}));a.throws(()=>conditions({...c(),warmupSeconds:0}));});
test('Core qualification retains approximation and cannot substitute for an external capture',()=>{const internal=run();internal.collector={id:'rezeal-render-loop',metric:'frame-interval-ms',approximateQuantiles:true,maxBinRelativeWidth:.02};internal.client={minecraft:'1.21.1',core:'34.2.0',configSchema:20};internal.conditions=null;internal.comparisonReady=false;delete internal.frames.low01Fps;const qualified=qualifyCore(internal,{...c(),participant:'rezeal'});a.equal(qualified.comparisonReady,true);a.equal(qualified.collector.approximateQuantiles,true);a.equal(internal.conditions,null);a.throws(()=>qualifyCore(internal,c()));a.throws(()=>compare(run(),qualified),/collector/);qualified.frames.low1Fps=null;a.throws(()=>compare(qualified,qualified),/Unqualified/);});
test('CLI creates output once, never overwrites it, does not invoke capture',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rezeal-offline-perf-'));try{const input=path.join(dir,'input.csv'),config=path.join(dir,'conditions.json'),out=path.join(dir,'run.json');fs.writeFileSync(input,bytes());fs.writeFileSync(config,JSON.stringify(c()));const args=['import-presentmon','--csv',input,'--conditions',config,'--process-id','42','--swapchain','0xabc','--collector-version','2.4.0','--out',out];a.equal(cli([...args]),'rezeal-performance-run');const original=fs.readFileSync(out);a.throws(()=>cli([...args]),/EEXIST/);a.deepEqual(fs.readFileSync(out),original);}finally{fs.rmSync(dir,{recursive:true,force:true});}});
