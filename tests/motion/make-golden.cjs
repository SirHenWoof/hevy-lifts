'use strict';
// Regenerates tests/motion/golden/bench-legacy.json from the legacy asset.
// Only run this when the approved flat bench is deliberately re-approved:
//   node tests/motion/make-golden.cjs --write [--force]
const fs = require('node:fs');
const path = require('node:path');
const {readLegacy, FRAMES, STRIDE, FPS, BONES} = require('./legacy.cjs');

const out = path.join(__dirname, 'golden', 'bench-legacy.json');
if (!process.argv.includes('--write')) { console.error('Refusing to write without --write'); process.exit(2); }
if (fs.existsSync(out) && !process.argv.includes('--force')) { console.error('Golden exists; pass --force to replace ' + out); process.exit(2); }
const m = readLegacy('mobile'), f = readLegacy('full');
if (m.sha256 !== f.sha256) { console.error('mobile and full poses differ; not writing'); process.exit(1); }
const golden = {
  clip: 'dumbbell-bench-press', source: 'blender/exports/{mobile,full}/asset.b64 (legacy single clip)',
  created: new Date().toISOString().slice(0, 10), frames: FRAMES, stride: STRIDE, fps: FPS, seconds: (FRAMES - 1) / FPS,
  layout: ['morph', 'act.pectoralis', 'act.deltoid', 'act.triceps', ...BONES.map(b => b + ' 3x4 column matrix (12)')],
  sha256Float32LE: m.sha256,
  poses: Array.from(m.poses, x => Math.round(x * 1e7) / 1e7)
};
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, JSON.stringify(golden) + '\n');
console.log('Wrote', out, golden.sha256Float32LE);
