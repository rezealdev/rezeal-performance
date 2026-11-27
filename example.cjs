'use strict';

const { compare, importPresentMon } = require('rezeal-performance');

const conditions = {
  minecraft: '1.21.1',
  javaMajor: 21,
  hardwareSha256: 'a'.repeat(64),
  worldSha256: 'b'.repeat(64),
  settingsSha256: 'c'.repeat(64),
  replaySha256: 'd'.repeat(64),
  resolution: [1280, 720],
  renderDistance: 12,
  simulationDistance: 8,
  fpsCap: 0,
  vsync: false,
  warmupSeconds: 60,
};

function syntheticRun(participant, buildMarker, slowFrameMs) {
  const rows = ['ProcessID,SwapChainAddress,MsBetweenPresents', '42,0xABC,0'];
  for (let index = 0; index < 3000; index++) {
    const intervalMs = index % 50 === 0 ? slowFrameMs : 10;
    rows.push(`42,0xABC,${intervalMs}`);
  }

  return importPresentMon(Buffer.from(rows.join('\n')), {
    processId: 42,
    swapchain: '0xABC',
    collectorVersion: '2.4.0',
    runConditions: { ...conditions, participant, buildSha256: buildMarker.repeat(64) },
  });
}

const baseline = syntheticRun('vanilla', 'e', 25);
const candidate = syntheticRun('fabric-sodium', 'f', 15);
const result = compare(baseline, candidate);
console.log('Synthetic data only. This example contains no measured Minecraft performance.');
console.table(Object.fromEntries(['averageFps', 'low1Fps', 'p99Ms'].map((name) => {
  const values = result.metrics[name];
  return [name, { [result.a]: values.a, [result.b]: values.b, difference: values.difference }];
})));
