'use strict';
// Independent reader for the legacy single-clip asset (blender/exports/<quality>/asset.b64).
// Layout (see blender/export_*.py): gzip( u32 headerLen | JSON header | float32[91*76] poses | mesh ).
// Each pose row: [morph, act.pectoralis, act.deltoid, act.triceps, 6 bones x 12].
// A bone block is a 3x4 matrix stored column by column: x axis, y axis, z axis, origin.
// Bone order: Upper arm.L, Forearm.L, Hand.L, Upper arm.R, Forearm.R, Hand.R.
// This reader deliberately does not reuse src/decode.js so the two can be cross-checked.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const FRAMES = 91, STRIDE = 76, FPS = 30;
const BONES = ['Upper arm.L', 'Forearm.L', 'Hand.L', 'Upper arm.R', 'Forearm.R', 'Hand.R'];

function readLegacy(quality) {
  return readAsset(path.join(ROOT, 'blender', 'exports', quality, 'asset.b64'), quality);
}
function readAsset(file, quality = null) {
  const text = fs.readFileSync(file, 'utf8').trim();
  const raw = zlib.gunzipSync(Buffer.from(text, 'base64'));
  const headerLen = raw.readUInt32LE(0);
  const header = JSON.parse(raw.subarray(4, 4 + headerLen).toString('latin1'));
  const start = 4 + headerLen, bytes = FRAMES * STRIDE * 4;
  if (raw.length < start + bytes) throw Error('Legacy asset truncated: ' + file);
  const poseBytes = Buffer.from(raw.subarray(start, start + bytes));
  const poses = new Float32Array(FRAMES * STRIDE);
  for (let i = 0; i < poses.length; i++) poses[i] = poseBytes.readFloatLE(i * 4);
  return {
    file, quality, header, poses, poseBytes,
    sha256: crypto.createHash('sha256').update(poseBytes).digest('hex')
  };
}

// Convert legacy poses to the draft bundle track layout for one clip.
function legacyToTracks(poses) {
  const n = poses.length / STRIDE;
  const bones = new Float64Array(n * 72), morph = new Float64Array(n);
  const act = {pectoralis: new Float64Array(n), deltoid: new Float64Array(n), triceps: new Float64Array(n)};
  for (let f = 0; f < n; f++) {
    const r = f * STRIDE;
    morph[f] = poses[r];
    act.pectoralis[f] = poses[r + 1]; act.deltoid[f] = poses[r + 2]; act.triceps[f] = poses[r + 3];
    for (let k = 0; k < 72; k++) bones[f * 72 + k] = poses[r + 4 + k];
  }
  return {n, bones, morph, activation: act};
}

module.exports = {ROOT, FRAMES, STRIDE, FPS, BONES, readLegacy, readAsset, legacyToTracks};
