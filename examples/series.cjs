'use strict';

const fs = require('node:fs');
const { resolve } = require('node:path');
const { syntheticPairs } = require('../studio/demo.cjs');

const [output, workload, ...extra] = process.argv.slice(2);
if (!output || extra.length || (workload !== undefined && workload !== '--application')) {
  console.error('Usage: node examples/series.cjs <new-output-directory> [--application]');
  process.exitCode = 1;
  return;
}

const root = resolve(output);
fs.mkdirSync(root);
function write(name, data) {
  fs.writeFileSync(resolve(root, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
}

const captures = workload === '--application'
  ? syntheticPairs(undefined, 'Renderer build (after)', 'Sample Renderer') : syntheticPairs();
const pairs = captures.map((pair, index) => {
  const baseline = 'baseline-' + (index + 1) + '.json';
  const candidate = 'candidate-' + (index + 1) + '.json';
  write(baseline, pair.baseline);
  write(candidate, pair.candidate);
  return { baseline, candidate };
});
write('manifest.json', { dataKind: 'synthetic', pairs });
console.log('Created six synthetic run reports and a series manifest.');
