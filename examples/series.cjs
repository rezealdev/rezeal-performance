'use strict';

const fs = require('node:fs');
const { resolve } = require('node:path');
const { importPresentMon } = require('rezeal-performance');
const conditions = require('./conditions.example.json');

const output = process.argv[2];
if (!output || process.argv.length !== 3) {
  console.error('Usage: node examples/series.cjs <new-output-directory>');
  process.exitCode = 1;
  return;
}

function sampleRun(side, index, slowFrameMs) {
  const pid = 4200 + side * 100 + index;
  const participant = side ? 'Mod build (after)' : conditions.participant;
  const buildSha256 = side ? 'f'.repeat(64) : conditions.buildSha256;
  const rows = ['ProcessID,SwapChainAddress,MsBetweenPresents', pid + ',0xAB,0'];
  for (let frame = 0; frame < 10000; frame++) {
    rows.push([pid, '0xAB', frame % 211 === 0 ? 110 : frame % 50 === 0 ? slowFrameMs : 10].join(','));
  }
  return importPresentMon(Buffer.from(rows.join('\n')), {
    processId: pid, swapchain: '0xAB', collectorVersion: '2.4.0',
    runConditions: { ...conditions, participant, buildSha256 },
  });
}

const root = resolve(output);
fs.mkdirSync(root);
function write(name, data) {
  fs.writeFileSync(resolve(root, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
}

const pairs = [[25, 22], [36, 24], [31, 27]].map(([slowA, slowB], index) => {
  const baseline = 'baseline-' + (index + 1) + '.json';
  const candidate = 'candidate-' + (index + 1) + '.json';
  write(baseline, sampleRun(0, index, slowA));
  write(candidate, sampleRun(1, index, slowB));
  return { baseline, candidate };
});
write('manifest.json', { dataKind: 'synthetic', pairs });
console.log('Created six synthetic run reports and a series manifest.');
