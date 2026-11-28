import { readFileSync } from 'node:fs';
import { compare, validate } from 'rezeal-performance';

const [baselineFile, candidateFile, ...extra] = process.argv.slice(2);
if (!baselineFile || !candidateFile || extra.length) {
  console.error('Usage: node compare-pair.cjs <baseline-run.json> <candidate-run.json>');
  process.exitCode = 1;
} else {
  const readRun = (file: string) => validate(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  const result = compare(readRun(baselineFile), readRun(candidateFile));
  console.log(JSON.stringify({ dataKind: result.dataKind ?? 'undeclared', metrics: result.metrics }, null, 2));
}
