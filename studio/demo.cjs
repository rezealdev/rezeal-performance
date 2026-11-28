'use strict';

const { importPresentMon, compareSeries } = require('../api.cjs');

function sampleCsv(pid, tail) {
  const rows = ['ProcessID,SwapChainAddress,MsBetweenPresents', pid + ',0xAB,0'];
  for (let number = 0; number < 10000; number++) {
    rows.push([pid, '0xAB', number % 211 === 0 ? 110 : number % 50 === 0 ? tail : 10].join(','));
  }
  return Buffer.from(rows.join('\n'));
}

function syntheticPairs(tails = [[25, 22], [36, 24], [31, 27]], candidateLabel = 'Mod build (after)', application) {
  const workload = application ? { application, scenarioSha256: 'b'.repeat(64) } : {
    minecraft: '1.20.1', javaMajor: 17, renderDistance: 12, simulationDistance: 8, worldSha256: 'b'.repeat(64),
  };
  const conditions = {
    ...workload, resolution: [1280, 720], fpsCap: 0, vsync: false, warmupSeconds: 60,
    hardwareSha256: 'a'.repeat(64), settingsSha256: 'c'.repeat(64),
    replaySha256: 'e'.repeat(64),
  };
  function sample(side, index, tail) {
    const pid = 4200 + side * 100 + index;
    return importPresentMon(sampleCsv(pid, tail), {
      processId: pid, swapchain: '0xAB', collectorVersion: '2.4.0', dataKind: 'synthetic',
      runConditions: {
        ...conditions, participant: side ? candidateLabel : application ? 'Renderer build (before)' : 'Mod build (before)',
        buildSha256: (side ? 'f' : 'd').repeat(64),
      },
    });
  }
  return tails.map(([a, b], index) => ({
    baseline: sample(0, index, a), candidate: sample(1, index, b),
  }));
}

function syntheticSeries() {
  return compareSeries(syntheticPairs(), { dataKind: 'synthetic' });
}

module.exports = { syntheticSeries, syntheticPairs, sampleCsv };
