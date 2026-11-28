'use strict';

const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { createSession, renderLabReport, validate, verifyLabReport } = require('rezeal-performance');

// Run this on a manifest and run files you control. Keep measured inputs local.
const [manifestFile, output, ...extra] = process.argv.slice(2);
if (!manifestFile || !output || extra.length) {
  console.error('Usage: node benchmark-report.cjs <series-manifest.json> <new-output-directory>');
  process.exitCode = 1;
  return;
}

const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const readRun = file => validate(JSON.parse(readFileSync(resolve(dirname(manifestFile), file), 'utf8')));
const pairs = manifest.pairs.map(({ baseline, candidate }) => ({
  baseline: readRun(baseline), candidate: readRun(candidate),
}));
const report = createSession({
  name: 'Build comparison',
  dataKind: manifest.dataKind,
  baseline: pairs.map(pair => pair.baseline),
  candidates: [{ name: 'Candidate', runs: pairs.map(pair => pair.candidate) }],
});
if (!verifyLabReport(report)) throw Error('Report integrity check failed.');

mkdirSync(output);
for (const [format, extension] of [['json', 'json'], ['markdown', 'md'], ['html', 'html']]) {
  writeFileSync(join(output, 'comparison.' + extension), renderLabReport(report, format), { flag: 'wx' });
}
console.log(report.dataKind + ' session quality: ' + report.comparisons[0].quality.status);
