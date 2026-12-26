'use strict';
// Which motion source does each exercise really play?
// The answer is measured, not read from a label: every bundle clip in an in-memory copy gets a fixed
// offset on its morph track, and the legacy bench a different one. The frame that comes out of the
// decoder then shows whether it came from the bundle clip, the legacy bench or src/kinematics.js.
// Both public entry points are used: makeClipMotion() and clipFor() (the seam src/player.js calls).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('./contract.cjs');
const {ROOT, STRIDE} = require('./legacy.cjs');
const {exercises} = require('./reference.cjs');

const BENCH = 'dumbbell-bench-press', BUNDLE_MARK = 1 / 16, LEGACY_MARK = 1 / 32;
const MODULES = ['inflater', 'decode', 'geom', 'legs', 'back', 'equipment', 'kinematics', 'clips'];
const code = () => MODULES.map(m => fs.readFileSync(path.join(ROOT, 'src', m + '.js'), 'utf8')).join('\n');

// Fresh instance per call: clipFor() keeps its library between calls.
function decoder(poses, clipBundle, clipMotionSource) {
  const f = vm.runInThisContext('(function(names,exercises,asset,clipBundle,clipMotionSource){\n' + code() +
    '\nreturn {createClips,makeClipMotion,makeMotion,clipFor};})', {filename: 'src-decoder-modules'});
  return f([], exercises, {poses}, clipBundle, clipMotionSource);
}
// Add a constant to every number of a track, whatever its encoding (binary tracks must be inlined first).
function shift(x, by) {
  if (typeof x === 'number') return x + by;
  if (Array.isArray(x)) return x.map(v => shift(v, by));
  if (ArrayBuffer.isView(x)) return Float32Array.from(x, v => v + by);
  if (x && x.data !== undefined) return {...x, data: shift(x.data, by)};
  if (x && x.chest !== undefined) return {...x, chest: shift(x.chest, by)};
  throw Error('cannot mark this morph encoding');
}
function markBundle(bundle) {
  if (!bundle) return null;
  const b = structuredClone(bundle);
  for (const c of b.schema === C.FRAGMENT ? [b] : b.clips) if (c.tracks && c.tracks.morph != null) c.tracks.morph = shift(c.tracks.morph, BUNDLE_MARK);
  return b;
}
function markPoses(poses) {
  const p = Float32Array.from(poses);
  for (let i = 0; i < p.length; i += STRIDE) p[i] += LEGACY_MARK;
  return p;
}
// Independent reading of the motionSource rule in the src/clips.js header.
const requestedFor = (setting, id, fallback) => (typeof setting === 'string' ? setting : setting && (setting[id] || setting['*'])) || fallback;

// bundle: inline JSON or null. setting: undefined | 'clip' | 'procedural' | {id: ..., '*': ...}.
// -> {rows: [{id, requested, actual, reason, hasRoot}], errors: [decoder error]}
// actual: 'clip' (the bundle's own clip), 'legacy' (91x76 bench block) or 'procedural' (kinematics.js).
function selection(bundle, setting, poses, declaredDefault) {
  const marked = markBundle(bundle), legacy = markPoses(poses);
  const d = decoder(legacy, marked, setting), clips = d.createClips(structuredClone(marked), {exercises, legacyPoses: legacy});
  const proc = d.makeMotion(poses), options = {exercises};
  if (setting !== undefined) options.motionSource = setting;
  const rig = d.makeClipMotion(clips, proc, options);
  const present = new Set((!bundle ? [] : bundle.schema === C.FRAGMENT ? [bundle] : bundle.clips).map(c => c.id));
  const rows = exercises.map((ex, e) => {
    const id = ex.id, lib = clips.get(id), page = d.clipFor(id), seen = new Set();
    for (const i of [0, 7, 20, 41, 66]) {
      const t = i / 30, p = proc(e, t), pm = p.morph, pb = Float32Array.from(p.bones), f = rig(e, t);
      if (!f) { seen.add('none'); continue; }
      const fm = f.morph, fb = Float32Array.from(f.bones), label = f.source;
      const base = lib ? lib.sample(t).morph : NaN; // carries its mark already
      const isClip = lib && Math.abs(fm - base) < 1e-6, isProc = Math.abs(fm - pm) < 1e-9 && fb.every((x, k) => x === pb[k]);
      if (isClip === isProc) throw Error(id + ': cannot tell which source produced the frame at sample ' + i + ' (morph ' + fm + ')');
      const actual = isProc ? 'procedural' : lib.legacy ? 'legacy' : 'clip';
      if (label !== (isProc ? 'procedural' : 'clip')) throw Error(id + ': frame says source "' + label + '" but plays ' + actual);
      if (rig.source(e) !== label) throw Error(id + ': rig.source() says "' + rig.source(e) + '" but the frame says "' + label + '"');
      // The page: clipFor() must give the same clip, or null when the player should use kinematics.js.
      const viaPage = page ? (Math.abs(page.sample(t).morph - base) < 1e-6 ? actual === 'procedural' ? 'clip' : actual : 'unknown') : 'procedural';
      if (viaPage !== actual) throw Error(id + ': makeClipMotion plays ' + actual + ' but the page seam clipFor() gives ' + viaPage);
      seen.add(actual);
    }
    if (seen.size !== 1) throw Error(id + ': source changes during the rep: ' + [...seen].join(','));
    const actual = [...seen][0], requested = requestedFor(setting, id, declaredDefault), err = clips.errors.find(x => x.id === id);
    const reason = requested !== 'clip' || actual === 'clip' ? '' : err ? 'clip dropped: ' + err.error : present.has(id) ? 'clip dropped without an error' : 'no clip in the bundle';
    return {id, requested, actual, reason, hasRoot: lib ? lib.hasRoot : null};
  });
  return {rows, errors: clips.errors};
}
// Remove a whole track, or one channel of it, from an inline {channels, data: rows} clip.
function removeTrack(clip, track) { delete clip.tracks[track]; }
function removeChannel(clip, track, channel) {
  const t = clip.tracks[track];
  if (!Array.isArray(t.channels)) { // {name: data}
    if (!(channel in t)) throw Error(track + '.' + channel + ' is not in the clip');
    delete t[channel];
  } else {
    const at = t.channels.indexOf(channel), w = t.data[0].length / t.channels.length;
    if (at < 0) throw Error(track + '.' + channel + ' is not in the clip');
    t.data = t.data.map(r => r.filter((_, k) => Math.floor(k / w) !== at));
    t.channels = t.channels.filter(c => c !== channel);
  }
  if (track === 'equipment' && clip.equipment && clip.equipment.objects) clip.equipment.objects = clip.equipment.objects.filter(c => c !== channel);
}
// The clip bundle and motion setting a real page would carry, taken from tools/build.cjs in memory.
function builtPage(quality) {
  const build = require(path.join(ROOT, 'tools', 'build.cjs')), page = build(quality);
  const line = name => { const m = page.match(new RegExp('^const ' + name + '=(.*);$', 'm')); return m ? JSON.parse(m[1]) : undefined; };
  const json = line('clipBundle'), setting = line('clipMotionSource');
  let bundle = json || null;
  if (json && json.clipsData && json.clipsData.b64) {
    const buf = Buffer.from(json.clipsData.b64, 'base64'), bin = new Float32Array(buf.length / 4);
    for (let i = 0; i < bin.length; i++) bin[i] = buf.readFloatLE(4 * i);
    bundle = C.inlineBundle({json, bin});
  }
  return {file: build.findClipBundle(quality), bundle, setting, hasDecoder: /function clipFor\(/.test(page)};
}

module.exports = {BENCH, selection, removeTrack, removeChannel, builtPage};
