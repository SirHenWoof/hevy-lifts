'use strict';
// Builds an in-memory "hevy-clips/1" bundle from the CURRENT production motion:
//   - dumbbell-bench-press from the legacy Blender poses (approved clip, exact frames)
//   - the other six from the procedural JavaScript in src/kinematics.js
// This is a SYNTHETIC reference (not a Blender export). It is used to exercise the validator,
// negative tests and diff tooling, and as the phase reference for real clips.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, BONES, readLegacy, legacyToTracks} = require('./legacy.cjs');

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
// Motion number = catalog motionIndex, not the workout's display order.
const inMotionOrder = w => [...w.exercises].sort((a, b) => w.catalog[a.id].motionIndex - w.catalog[b.id].motionIndex);
const exercises = inMotionOrder(JSON.parse(read('src/workout.json')));

function production(poses) {
  const src = ['inflater', 'decode', 'geom', 'legs', 'back', 'equipment', 'kinematics'].map(m => read('src/' + m + '.js')).join('\n');
  const api = vm.runInThisContext('(function(names,exercises){\n' + src + '\nreturn {makeMotion,unpack,useRig};})')([], exercises);
  return {api, rig: api.makeMotion(poses)};
}

const GRIP = [0, .04, 0]; // grip point in hand-local coordinates (synthetic)
function buildReference() {
  const legacy = readLegacy('mobile');
  const {rig} = production(legacy.poses);
  const clips = exercises.map((ex, e) => {
    const n = Math.round(ex.duration * 30) + 1;
    const bones = [], morph = [], act = [[], [], []], grips = {L: [], R: []}, eq = {};
    const push = (k, v) => (eq[k] = eq[k] || []).push(...v);
    for (let i = 0; i < n; i++) {
      const r = rig(e, i / 30), B = r.bones;
      for (let s = 1; s <= 6; s++) for (const c of [0, 4, 8, 12]) bones.push(B[16 * s + c], B[16 * s + c + 1], B[16 * s + c + 2]);
      morph.push(r.morph); r.act.forEach((v, k) => act[k].push(v));
      const affine = (slot, origin) => { const o = 16 * slot; return [...B.slice(o, o + 3), ...B.slice(o + 4, o + 7), ...B.slice(o + 8, o + 11), ...(origin || B.slice(o + 12, o + 15))]; };
      for (const [side, s] of [['L', 3], ['R', 6]]) {
        const o = 16 * s, g = [0, 1, 2].map(k => B[o + 12 + k] + B[o + k] * GRIP[0] + B[o + 4 + k] * GRIP[1] + B[o + 8 + k] * GRIP[2]);
        grips[side].push(...g, 1);
        if (e >= 1 && e <= 4) push('dumbbell.' + side, affine(s, g));
      }
      if (e === 5 || e === 6) {
        push('weight-stack', affine(8)); push('cable', affine(9)); push('cable-junction', affine(12));
        push('cable.L', affine(10)); push('cable.R', affine(11));
      }
    }
    const names = ['pectoralis-major', 'deltoid', 'triceps-brachii'];
    const tracks = {bones, morph, activation: Object.fromEntries(names.map((k, i) => [k, act[i]])), grips, equipment: eq};
    if (e === 4) { // approved legacy clip, exact poses
      const t = legacyToTracks(legacy.poses);
      Object.assign(tracks, {bones: Array.from(t.bones), morph: Array.from(t.morph),
        activation: Object.fromEntries(Object.values(t.activation).map((v, k) => [names[k], Array.from(v)]))});
    }
    return {id: ex.id, duration: ex.duration, samples: n, loop: true, bones: BONES, approved: e === 4, source: e === 4 ? 'legacy' : 'procedural', tracks};
  });
  return {schema: 'hevy-clips/1', fps: 30, up: 'Z', synthetic: true, clips};
}

module.exports = {exercises, production, buildReference};
