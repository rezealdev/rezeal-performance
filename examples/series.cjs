'use strict';

const fs = require('node:fs');
const { resolve } = require('node:path');
const { syntheticPairs } = require('../studio/demo.cjs');

const output = process.argv[2];
if (!output || process.argv.length !== 3) {
  console.error('Usage: node examples/series.cjs <new-output-directory>');
  process.exitCode = 1;
  return;
}

const root = resolve(output);
fs.mkdirSync(root);
function write(name, data) {
  fs.writeFileSync(resolve(root, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
}

const pairs = syntheticPairs().map((pair, index) => {
  const baseline = 'baseline-' + (index + 1) + '.json';
  const candidate = 'candidate-' + (index + 1) + '.json';
  write(baseline, pair.baseline);
  write(candidate, pair.candidate);
  return { baseline, candidate };
});
write('manifest.json', { dataKind: 'synthetic', pairs });
console.log('Created six synthetic run reports and a series manifest.');
