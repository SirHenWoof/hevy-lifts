#!/usr/bin/env node
'use strict';
// Motion, timing and export regression tests for the "hevy-clips/1" bundle.
//
//   node tests/motion.cjs                         run everything that can run here
//   node tests/motion.cjs --bundle <dir|dir/bundle.json> [...]   also validate explicit bundles
//   node tests/motion.cjs --diff <base> <mutated> --expect <clip-id> samples=51 channels=Hand.L,machine-handle.L [tolerance=1e-6]
//                                                 keyframe trace: every float outside that set is listed and fails the run.
//                                                 Exact by default (even +0/-0). Paths may be folders or bundle.json files.
//                                                 A channel may be written track.channel, e.g. grips.L. samples= takes 51 or 45-55,60.
//   --require-complete                            an incomplete bundle (fewer than 7 clips) is FAIL, not PENDING
//   --require-clip <clip-id> [...]                those exercises must play from the bundle clip: in each --bundle with
//                                                 motionSource 'clip', else in the page tools/build.cjs builds, as built
//   --no-log                                      do not write a log file
// Evidence: each run writes a new timestamped motion-<time>.log/.json; existing files are never overwritten.
// An option this file does not know, or one without its values, is a FAIL, never a silent skip.
//
// Status words: PASS, FAIL, SKIP (input absent), PENDING (waits on another task),
// UNVERIFIED (needs Blender output that was not present), NOTE (informational mismatch or known gap),
// FALLBACK (clip playback was asked for, but another motion plays: not a pass for that clip).
// Only FAIL sets a non-zero exit code.
// Labels for bundles say where the file came from:
//   PUBLISHED = under blender/exports/ (not staging or .prev) of the tree being tested; FIXTURE = under tests/fixtures/;
//   SCRATCH   = anywhere else, including staging and copies elsewhere. Never published output.
// Labels for everything else: LIVE = src/ and the legacy asset in the tree being tested, not a bundle;
//   SYNTHETIC = in-memory data built by tests/motion/reference.cjs or an in-memory edit of a fixture.
// Per-clip rows also print source.kind, so a procedural clip inside a PUBLISHED bundle stays visible.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const {ROOT, readLegacy, readAsset, FRAMES, STRIDE} = require('./motion/legacy.cjs');
const C = require('./motion/contract.cjs');
const D = require('./motion/strict-diff.cjs');
const S = require('./motion/selection.cjs');
const N = require('./motion/names-split.cjs');
const {exercises, production, buildReference} = require('./motion/reference.cjs');
const limits = require('./motion/limits.json');
const golden = require('./motion/golden/bench-legacy.json');

const argv = process.argv.slice(2);
const opt = name => {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const rest = argv.slice(i + 1), end = rest.findIndex(a => a.startsWith('--'));
  return end < 0 ? rest : rest.slice(0, end);
};
const lines = [], results = [];
// Evidence must hold project-relative paths only: strip the project root, home and temp dirs.
const scrub = s => String(s).split(ROOT + path.sep).join('').split(ROOT).join('.')
  .split(os.tmpdir()).join('<tmp>').split(os.homedir()).join('~');
const log = s => { s = scrub(s); lines.push(s); console.log(s); };
function record(status, label, name, detail = '') {
  results.push({status, label, name: scrub(name), detail: scrub(detail)});
  log(status.padEnd(10) + ' [' + label + '] ' + name + (detail ? '  -- ' + detail : ''));
}
function test(label, name, fn) {
  try { const d = fn(); record('PASS', label, name, d || ''); }
  catch (e) { record('FAIL', label, name, String(e && e.message || e).slice(0, 2000)); }
}
const must = (ok, msg) => { if (!ok) throw Error(msg); };
const limitsFor = id => ({...limits.default, ...(limits.exercises[id] || {})});
const clone = x => structuredClone(x);
// Every clip, built-in or bundled, is judged by the same loop limit (limits.default.seamEpsilon, 0.001).
// For clips sampled from the built-in motion the cause is named inside the FAIL line; it is never an allowance.
const withCause = (errors, builtIn) => errors.map(e => builtIn && e.startsWith('loop seam activation.')
  ? e + ' (limit ' + limits.default.seamEpsilon + '; cause: src/kinematics.js effort is .19 at the start and .18 at the end)' : e);
// Clean baseline for negative tests: the last activation sample is set to the first. Never a result for the original clip.
const CLOSED = ' (loop-closed in-memory copy)';
const loopClosed = b => { const c = clone(b); for (const x of c.clips) for (const a of Object.values(x.tracks.activation)) a[a.length - 1] = a[0]; return c; };
const sha = (file, io = disk) => crypto.createHash('sha256').update(io.read(file)).digest('hex');
// File access used by the bundle loader and the trace. Self-tests put memory(files) over the disk,
// so they need no temporary folder: nothing is created and nothing has to be removed.
const disk = {read: f => fs.readFileSync(f), isDirectory: f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } }};
const memory = files => ({
  read: f => files.has(f) ? Buffer.from(files.get(f)) : disk.read(f),
  isDirectory: f => [...files.keys()].some(k => k.startsWith(f + path.sep)) || disk.isDirectory(f)
});
const rel = f => path.relative(ROOT, f);
// Where a bundle file came from, by its real path (symbolic links resolved).
const real = f => { try { return fs.realpathSync(path.resolve(f)); } catch { return path.resolve(f); } };
const under = (f, ...dirs) => real(f).startsWith(path.join(real(ROOT), ...dirs) + path.sep);
function provenance(f) {
  if (under(f, 'tests', 'fixtures')) return {label: 'FIXTURE', where: 'tests/fixtures'};
  if (under(f, 'blender', 'exports')) {
    const aside = path.relative(path.join(real(ROOT), 'blender', 'exports'), real(f)).split(path.sep).find(x => /^(staging|\.prev)/.test(x));
    return aside ? {label: 'SCRATCH', where: 'blender/exports ' + aside} : {label: 'PUBLISHED', where: 'blender/exports'};
  }
  return {label: 'SCRATCH', where: under(f, 'evidence') ? 'evidence copy' : under(f) ? 'project tree, not an export folder' : 'outside the project'};
}
const weakest = labels => ['SCRATCH', 'FIXTURE', 'PUBLISHED'].find(l => labels.includes(l));
// A directory argument means <dir>/bundle.json.
const asBundle = (f, io = disk) => { const p = path.resolve(f); return io.isDirectory(p) ? path.join(p, 'bundle.json') : p; };
const STABLE_IDS = ['stretching', 'dumbbell-shoulder-press', 'dumbbell-incline-bench-press', 'dumbbell-bicep-curl',
  'dumbbell-bench-press', 'triceps-rope-pushdown', 'machine-seated-row'];

log('# Motion regression ' + new Date().toISOString() + ' node ' + process.version);
log('# PUBLISHED and FIXTURE labels describe paths inside the tree being tested; compare the printed sha256 with the real project when this is a copy.');
// What this run tests: sha256 of every source file, compared again before the summary.
const tested = N.sourceHashes();
for (const [f, h] of tested) log('# source ' + h + '  ' + f);
const OPTIONS = {'--bundle': true, '--diff': true, '--expect': true, '--require-clip': true, '--require-complete': false, '--no-log': false};
for (const [i, a] of argv.entries()) {
  if (a.startsWith('--') && !(a in OPTIONS)) record('FAIL', 'LIVE', 'command line', 'unknown option ' + a);
  else if (OPTIONS[a] === true && !opt(a).length) record('FAIL', 'LIVE', 'command line', a + ' was given without a value');
  else if (a in OPTIONS && argv.indexOf(a) !== i) record('FAIL', 'LIVE', 'command line', a + ' was given twice');
  else if (!a.startsWith('--') && OPTIONS[argv.slice(0, i).reverse().find(x => x.startsWith('--'))] !== true) record('FAIL', 'LIVE', 'command line', 'unexpected argument ' + a);
}

// ---------------------------------------------------------------- 1. stable IDs
test('LIVE', 'src/workout.json keeps the seven stable exercise IDs in motion order', () => {
  must(JSON.stringify(exercises.map(e => e.id)) === JSON.stringify(STABLE_IDS), 'ids ' + exercises.map(e => e.id).join(','));
  must(exercises.every(e => typeof e.duration === 'number' && e.duration > 0), 'bad duration');
  return exercises.map(e => e.id + '=' + e.duration + 's/' + C.expectedSamples(e.duration)).join(' ');
});

// ---------------------------------------------------------------- 2. legacy bench golden
const legacy = {};
for (const q of ['mobile', 'full']) {
  test('LIVE', q + ' asset bench poses match golden sha256 (91x76 float32)', () => {
    legacy[q] = readLegacy(q);
    must(legacy[q].sha256 === golden.sha256Float32LE, 'sha256 ' + legacy[q].sha256 + ' != golden ' + golden.sha256Float32LE);
    return rel(legacy[q].file);
  });
  test('LIVE', q + ' asset bench poses within ' + limits.benchGoldenEpsilon + ' of golden values', () => {
    const p = legacy[q].poses;
    must(golden.poses.length === FRAMES * STRIDE && p.length === golden.poses.length, 'length');
    let worst = 0, at = 0;
    for (let i = 0; i < p.length; i++) { const d = Math.abs(p[i] - golden.poses[i]); if (d > worst) { worst = d; at = i; } }
    must(worst <= limits.benchGoldenEpsilon, 'frame ' + Math.floor(at / STRIDE) + ' channel ' + at % STRIDE + ' off by ' + worst);
    return 'max delta ' + worst.toExponential(2);
  });
}
let prod;
test('LIVE', 'production src/decode.js unpack() returns the same poses as the independent reader (both qualities)', () => {
  prod = production(legacy.mobile.poses);
  for (const q of ['mobile', 'full']) {
    const payload = fs.readFileSync(legacy[q].file, 'utf8').trim();
    const names = JSON.parse(fs.readFileSync(path.join(ROOT, 'blender/exports', q, 'names.json'), 'utf8'));
    const api = vm.runInThisContext('(function(names,exercises){\n' + ['inflater', 'decode'].map(m => fs.readFileSync(path.join(ROOT, 'src', m + '.js'), 'utf8')).join('\n') + '\nreturn {unpack};})')(names, exercises);
    const poses = api.unpack(payload).poses;
    must(poses.every((x, i) => Object.is(x, legacy[q].poses[i])), q + ' poses differ');
  }
});
test('LIVE', 'player makeMotion() plays the golden bench at every 1/30 s sample', () => {
  const e = STABLE_IDS.indexOf('dumbbell-bench-press');
  let worst = 0;
  for (let f = 0; f < FRAMES; f++) {
    const r = prod.rig(e, f / 30);
    for (let b = 0; b < 6; b++) for (let c = 0; c < 4; c++) for (let k = 0; k < 3; k++)
      worst = Math.max(worst, Math.abs(r.bones[16 * (b + 1) + 4 * c + k] - golden.poses[f * STRIDE + 4 + b * 12 + c * 3 + k]));
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(r.act[k] - golden.poses[f * STRIDE + 1 + k]));
    worst = Math.max(worst, Math.abs(r.morph - golden.poses[f * STRIDE]));
  }
  must(worst < 1e-5, 'player bench deviates ' + worst);
  return 'max delta ' + worst.toExponential(2);
});

// ---------------------------------------------------------------- 3. reference bundle
let ref, refClips;
test('SYNTHETIC', 'reference bundle (legacy bench + procedural JS, not Blender) passes the validator', () => {
  ref = buildReference();
  const v = C.validateBundle(ref, exercises);
  must(!v.errors.length, v.errors.join('; '));
  refClips = v.clips;
  return v.clips.size + ' clips';
});
for (const id of STABLE_IDS) test(id === 'dumbbell-bench-press' ? 'LIVE' : 'SYNTHETIC',
  'motion checks ' + id + (id === 'dumbbell-bench-press' ? ' (legacy Blender poses)' : ' (procedural fallback)'), () => {
    const c = refClips.get(id), r = C.checkMotion(c, limitsFor(id), c);
    must(!r.errors.length, withCause(r.errors, id !== 'dumbbell-bench-press').join('; '));
    return summary(r.info);
  });
let closedRef, closedClips;
test('SYNTHETIC', 'baseline for negative tests: all seven clips pass the original limits' + CLOSED, () => {
  const b = loopClosed(ref), v = C.validateBundle(b, exercises);
  must(!v.errors.length && v.clips.size === 7, v.errors.join('; ') || v.clips.size + ' clips');
  const bad = [...v.clips].flatMap(([id, c]) => C.checkMotion(c, limitsFor(id), refClips.get(id)).errors.map(e => id + ': ' + e));
  must(!bad.length, bad.join('; '));
  closedRef = b; closedClips = v.clips;
  return 'the uncorrected clips are judged in the motion checks above';
});
test('SYNTHETIC', 'one loop limit of 0.001 for every clip: no override in limits.json, a gap of 0.0011 is rejected and 0.0009 accepted on all seven' + CLOSED, () => {
  must(limits.default.seamEpsilon === .001, 'seamEpsilon is ' + limits.default.seamEpsilon);
  must((JSON.stringify(limits).match(/"[^"]*seam[^"]*":/gi) || []).length === 1, 'limits.json holds more than one seam limit');
  for (const id of STABLE_IDS) for (const [gap, bad] of [[.0011, true], [.0009, false]]) {
    const c = clone(closedClips.get(id)), a = Object.values(c.activation)[0]; a[a.length - 1] = a[0] + gap;
    // An allowance passed in by a caller must have no effect either.
    const e = C.checkMotion(c, {...limitsFor(id), activationSeamEpsilon: .011}, refClips.get(id)).errors.filter(x => x.startsWith('loop seam activation.'));
    must(e.length === (bad ? 1 : 0), id + ' gap ' + gap + ': ' + (e.join('; ') || 'accepted'));
  }
});
// kinematics.js body transform per sample (n x 12), for the distance printed by the root check.
function kinematicsRoot(id) {
  const e = STABLE_IDS.indexOf(id), out = [];
  for (let i = 0; i < C.expectedSamples(exercises[e].duration); i++) { const B = prod.rig(e, i / 30).bones; for (const c of [0, 4, 8, 12]) out.push(B[c], B[c + 1], B[c + 2]); }
  return out;
}
for (const id of STABLE_IDS) test('LIVE', 'kinematics.js body transform passes the root rule: ' + id, () => {
  const r = C.checkRoot({id, n: C.expectedSamples(exercises.find(e => e.id === id).duration), root: kinematicsRoot(id)}, limitsFor(id));
  must(!r.errors.length, r.errors.join('; '));
  return summary(r.info);
});
function summary(i) {
  return Object.entries(i).map(([k, v]) => k + '=' + (Math.abs(v) < 1e-3 && v ? v.toExponential(1) : +v.toFixed(3))).join(' ');
}

// Bench clip in a bundle must equal the legacy golden.
const ACT_MAP = [['pectoralis', /pec|chest/i], ['deltoid', /delt|shoulder/i], ['triceps', /tricep/i]];
function compareBench(clip, eps = limits.benchGoldenEpsilon) {
  must(clip, 'bundle has no dumbbell-bench-press clip');
  must(clip.n === FRAMES && Math.abs(clip.seconds - golden.seconds) < 1e-9, 'bench timing ' + clip.seconds + ' s / ' + clip.n + ' samples, expected 3 s / 91');
  let worst = 0, where = '';
  const cmp = (a, b, name) => { const d = Math.abs(a - b); if (d > worst) { worst = d; where = name; } };
  for (let f = 0; f < FRAMES; f++) {
    for (let k = 0; k < 72; k++) cmp(clip.bones[f * 72 + k], golden.poses[f * STRIDE + 4 + k], 'bones f' + f + ' k' + k);
    if (clip.morph) cmp(clip.morph[f], golden.poses[f * STRIDE], 'morph f' + f);
  }
  for (const [k, [, re]] of ACT_MAP.entries()) {
    const name = Object.keys(clip.activation).find(n => re.test(n));
    must(name, 'no activation channel matching ' + re);
    for (let f = 0; f < FRAMES; f++) cmp(clip.activation[name][f], golden.poses[f * STRIDE + 1 + k], 'activation.' + name + ' f' + f);
  }
  must(clip.morph, 'bench morph track missing');
  must(worst <= eps, 'bench differs from approved legacy clip at ' + where + ' by ' + worst.toExponential(2));
  return worst;
}
test('SYNTHETIC', 'golden bench comparator accepts the reference bench clip', () => 'max delta ' + compareBench(refClips.get('dumbbell-bench-press')).toExponential(2));

// ---------------------------------------------------------------- 4. negative tests
const benchIdx = STABLE_IDS.indexOf('dumbbell-bench-press'), rowIdx = STABLE_IDS.indexOf('machine-seated-row');
function rejects(name, mutate, expect, {strict = true, motion = null} = {}) {
  // Motion cases start from the loop-closed copy, so the expected error can only come from the mutation.
  test('SYNTHETIC', 'rejects: ' + name + (motion ? CLOSED : ''), () => {
    if (motion) { const base = C.checkMotion(closedClips.get(motion), limitsFor(motion), refClips.get(motion)).errors; must(!base.length, 'baseline is not clean: ' + base.join('; ')); }
    const b = clone(motion ? closedRef : ref);
    const r = mutate(b);
    let msgs;
    if (typeof r === 'string') { try { JSON.parse(r); msgs = ['parsed']; } catch (e) { msgs = ['parse error: ' + e.message]; } }
    else {
      const v = C.validateBundle(b, exercises, {requireAll: strict});
      msgs = strict ? v.errors : v.errors.concat(v.warnings);
      if (motion && !v.errors.length) msgs = C.checkMotion(v.clips.get(motion), limitsFor(motion), refClips.get(motion)).errors;
    }
    must(msgs.some(m => expect.test(m)), 'expected ' + expect + ', got: ' + (msgs.join('; ') || 'accepted'));
    return msgs.find(m => expect.test(m));
  });
}
const rowBones = b => b.clips[rowIdx].tracks.bones;
rejects('truncated JSON', b => JSON.stringify(b).slice(0, 5000), /parse error/);
rejects('wrong version', b => { b.schema = 'hevy-clips/2'; }, /version/);
rejects('fps 24', b => { b.fps = 24; }, /fps/);
rejects('Y-up bundle', b => { b.up = 'Y'; }, /not Z/);
rejects('NaN in bones', b => { rowBones(b)[100] = NaN; }, /NaN/);
rejects('null in activation', b => { b.clips[2].tracks.activation.deltoid[5] = null; }, /NaN|non-numbers/);
rejects('sample count != round(seconds*30)+1 (bones short one sample)', b => { rowBones(b).length -= 72; }, /samples x 72/);
rejects('declared samples wrong', b => { b.clips[0].samples = 150; }, /samples 150/);
rejects('seconds negative', b => { b.clips[1].duration = -3; }, /seconds invalid/);
test('SYNTHETIC', 'rejects: incline press lasting 2 s with 61 matching samples while src/workout.json says 3 s' + CLOSED, () => {
  const b = clone(closedRef), c = b.clips.find(x => x.id === 'dumbbell-incline-bench-press'), n = 61, t = c.tracks;
  // Resample 91 rows to 61 (step 1.5) so that every track fits the shorter clip and still closes the loop.
  const fit = a => { const w = a.length / 91; return Array.from({length: n * w}, (_, k) => { const x = Math.floor(k / w) * 1.5, i = Math.floor(x), j = Math.ceil(x), q = k % w; return a[i * w + q] + (a[j * w + q] - a[i * w + q]) * (x - i); }); };
  const all = o => Object.fromEntries(Object.entries(o).map(([k, a]) => [k, fit(a)]));
  Object.assign(c, {duration: 2, samples: n, tracks: {bones: fit(t.bones), morph: fit(t.morph), activation: all(t.activation), grips: all(t.grips), equipment: all(t.equipment)}});
  // Control: against a workout that says 2 s the same bundle is valid, so the duration is the only fault.
  const ok = C.validateBundle(b, exercises.map(e => e.id === c.id ? {...e, duration: 2} : e));
  must(!ok.errors.length && ok.clips.size === 7, 'control: ' + ok.errors.join('; '));
  const e = C.validateBundle(b, exercises, {requireAll: false}).errors;
  must(e.length === 1 && /seconds 2 differs from workout duration 3$/.test(e[0]), 'got: ' + (e.join('; ') || 'accepted'));
  return e[0];
});
rejects('times not on the 30 fps grid', b => { b.clips[3].times = Array.from({length: 91}, (_, i) => i / 29.97); }, /i\/30/);
rejects('extra unknown clip id', b => { b.clips.push({...clone(b.clips[0]), id: 'cable-fly'}); }, /not in src\/workout.json/);
rejects('duplicate clip id', b => { b.clips.push(clone(b.clips[0])); }, /duplicate/);
rejects('clips reordered', b => { [b.clips[0], b.clips[1]] = [b.clips[1], b.clips[0]]; }, /order/);
rejects('missing clip (strict export check)', b => { b.clips.splice(rowIdx, 1); }, /missing clips: machine-seated-row/);
rejects('missing clip reported for fallback (lenient decoder mode)', b => { b.clips.splice(rowIdx, 1); }, /missing clips: machine-seated-row/, {strict: false});
rejects('activation above 1', b => { b.clips[5].tracks.activation['triceps-brachii'][10] = 1.2; }, /outside 0\.\.1/);
rejects('activation as unnamed array', b => { b.clips[5].tracks.activation = [[0]]; }, /named channels/);
rejects('grips missing', b => { delete b.clips[3].tracks.grips.R; }, /grips\.R/);
rejects('loop seam broken (last row sample moved 5 mm)', b => { const t = rowBones(b); t[t.length - 72 + 9 + 24] += .005; }, /loop seam bones/, {motion: 'machine-seated-row'});
rejects('activation seam broken', b => { const a = b.clips[rowIdx].tracks.activation['pectoralis-major']; a[a.length - 1] += .1; }, /loop seam activation/, {motion: 'machine-seated-row'});
rejects('forearm stretched 4 mm', b => {
  const t = rowBones(b);
  for (let i = 0; i < t.length / 72; i++) for (const bone of [2, 5]) t[i * 72 + bone * 12 + 9 + 1] += .004 * Math.sin(Math.PI * i / (t.length / 72 - 1));
}, /segment length/, {motion: 'machine-seated-row'});
rejects('right hand out of sync with left', b => {
  const t = b.clips[2].tracks.bones, n = t.length / 72, src = t.slice();
  for (let i = 0; i < n; i++) for (let k = 36; k < 72; k++) t[i * 72 + k] = src[((i + 6) % (n - 1)) * 72 + k];
}, /not mirrored/, {motion: 'dumbbell-incline-bench-press'});
rejects('single-frame pop (velocity spike)', b => { const t = b.clips[3].tracks.bones; for (const o of [0, 12, 24]) t[40 * 72 + o + 11] += .03; }, /velocity jump|speed/, {motion: 'dumbbell-bicep-curl'});
rejects('grip slides along the hand', b => { const g = b.clips[1].tracks.grips.L; for (let i = 0; i < g.length / 4; i++) g[4 * i] += .006 * Math.sin(Math.PI * i / 90); }, /hand-to-grip offset slides/, {motion: 'dumbbell-shoulder-press'});
rejects('dumbbell detached from grip', b => { const g = b.clips[benchIdx].tracks.equipment['dumbbell.R']; for (let i = 0; i < g.length / 12; i++) g[12 * i + 11] += .01 * Math.sin(Math.PI * i / 90); }, /drifts/, {motion: 'dumbbell-bench-press'});
rejects('weight stack frozen on pushdown', b => { b.clips[5].tracks.equipment['weight-stack'].fill(0); }, /stack travel|does not follow/, {motion: 'triceps-rope-pushdown'});
rejects('seated row without a stack track', b => { delete b.clips[rowIdx].tracks.equipment['weight-stack']; }, /no stack track/, {motion: 'machine-seated-row'});
rejects('activation shifted a quarter cycle off the motion', b => {
  for (const [k, a] of Object.entries(b.clips[3].tracks.activation)) { const m = a.length - 1, s = a.slice(); b.clips[3].tracks.activation[k] = s.map((_, i) => s[(i + Math.round(m / 4)) % m]); }
}, /activation phase/, {motion: 'dumbbell-bicep-curl'});
rejects('flat activation', b => { for (const a of Object.values(b.clips[0].tracks.activation)) a.fill(.5); }, /changes only/, {motion: 'stretching'});
rejects('hand travel too small (frozen arms)', b => { const t = b.clips[1].tracks.bones; for (let i = 1; i < t.length / 72; i++) for (let k = 0; k < 72; k++) t[i * 72 + k] = t[k]; }, /hand travel/, {motion: 'dumbbell-shoulder-press'});
test('SYNTHETIC', 'rejects: approved bench altered by 1 mm', () => {
  const b = clone(ref); b.clips[benchIdx].tracks.bones[45 * 72 + 9 + 24] += .001;
  const v = C.validateBundle(b, exercises);
  try { compareBench(v.clips.get('dumbbell-bench-press')); } catch (e) { must(/differs from approved/.test(e.message), e.message); return e.message; }
  throw Error('altered bench accepted');
});

// ---------------------------------------------------------------- 5. keyframe-trace diff
function expectOnly(base, mutated, id) {
  const d = C.diffBundles(base, mutated, exercises);
  must(!d.added.length && !d.removed.length, 'clips added/removed: ' + d.added.concat(d.removed).join(','));
  must(d.changed.has(id), id + ' did not change');
  const others = [...d.changed.keys()].filter(k => k !== id);
  must(!others.length, 'unrelated clips changed: ' + others.join(','));
  const unchanged = d.compared.filter(k => k !== id);
  return id + ' changed (' + d.changed.get(id).map(x => x.track + ' ' + x.maxDelta.toExponential(1)).join(', ') + '); ' +
    unchanged.length + ' other clip(s) present in both and identical' + (unchanged.length ? ': ' + unchanged.join(',') : '');
}
function keyframeEdit(b, id, frame = 30, width = 10, dz = .02) {
  const c = b.clips.find(x => x.id === id), t = c.tracks.bones, n = t.length / 72;
  for (let i = 0; i < n; i++) {
    const w = Math.max(0, 1 - Math.abs(i - frame) / width) ** 2;
    if (w) for (const bone of [0, 1, 2, 3, 4, 5]) t[i * 72 + bone * 12 + 11] += dz * w;
  }
}
test('SYNTHETIC', 'diff tool: a one-keyframe edit on a temporary copy changes only machine-seated-row', () => {
  const m = clone(ref); keyframeEdit(m, 'machine-seated-row');
  return expectOnly(ref, m, 'machine-seated-row');
});
test('SYNTHETIC', 'diff tool via the file loader: edit a serialized copy in memory, then compare bundles by clip id', () => {
  const files = new Map(), io = memory(files), a = path.resolve('/in-memory/base.json'), b = path.resolve('/in-memory/mutated.json');
  files.set(a, JSON.stringify(ref));
  const m = JSON.parse(io.read(a).toString('utf8')); keyframeEdit(m, 'triceps-rope-pushdown');
  files.set(b, JSON.stringify(m));
  return expectOnly(C.loadBundleFile(a, io.read), C.loadBundleFile(b, io.read), 'triceps-rope-pushdown');
});
test('SYNTHETIC', 'diff tool flags an unrelated clip change', () => {
  const m = clone(ref); keyframeEdit(m, 'machine-seated-row'); m.clips[0].tracks.morph[3] += 1e-4;
  try { expectOnly(ref, m, 'machine-seated-row'); } catch (e) { must(/unrelated clips changed: stretching/.test(e.message), e.message); return e.message; }
  throw Error('unrelated change not detected');
});

// 5b. sample- and channel-exact diff (tests/motion/strict-diff.cjs)
const ROW = 'machine-seated-row', PUSHDOWN = 'triceps-rope-pushdown', BENCH = 'dumbbell-bench-press';
const bump = (b, bone, sample, k, by, id = ROW) => { b.clips.find(c => c.id === id).tracks.bones[sample * 72 + bone * 12 + k] += by; };
const judge = (a, b, expect) => D.judge(D.strictDiff(a, b), D.parseExpect(expect.split(' ')));
const EDIT = ROW + ' samples=51 channels=Hand.L';
const edited = () => { const m = clone(ref); bump(m, 2, 51, 4, .2); return m; };
test('SYNTHETIC', 'strict diff: accepts an edit that stays in the named sample and channel', () => {
  const j = judge(ref, edited(), EDIT);
  must(!j.errors.length && j.inside.length === 1 && !j.outside.length, j.errors.join('; ') || j.inside.length + ' inside');
  return D.describe(j.inside[0]);
});
function strictRejects(name, mutate, expected, {expect = EDIT, outside = null} = {}) {
  test('SYNTHETIC', 'strict diff rejects: ' + name, () => {
    const m = edited(); mutate(m);
    const j = judge(ref, m, expect);
    must(j.errors.some(e => expected.test(e)), 'expected ' + expected + ', got: ' + (j.errors.join('; ') || 'accepted'));
    if (outside) must(j.outside.length === 1 && outside.test(D.describe(j.outside[0])), 'wrong float reported: ' + j.outside.map(D.describe).join('; '));
    return outside ? D.describe(j.outside[0]) : j.errors.find(e => expected.test(e));
  });
}
strictRejects('same channel, neighbouring sample, 1e-7', m => bump(m, 2, 52, 9, 1e-7), /1 float\(s\) changed outside/, {outside: /bones\.Hand\.L sample 52 component 9: .* size /});
strictRejects('same sample, other channel', m => bump(m, 1, 51, 0, 1e-7), /1 float\(s\) changed outside/, {outside: /bones\.Forearm\.L sample 51 /});
strictRejects('unrelated clip', m => { m.clips[0].tracks.morph[3] += 1e-7; }, /1 float\(s\) changed outside/, {outside: /^stretching morph\.chest sample 3 /});
strictRejects('activation outside the set', m => { m.clips[rowIdx].tracks.activation.deltoid[51] += 1e-7; }, /1 float\(s\) changed outside/, {outside: /activation\.deltoid sample 51 /});
strictRejects('sign of zero only', m => { const t = m.clips[rowIdx].tracks.equipment['weight-stack']; must(Object.is(t[1], 0), 'test needs +0'); t[1] = -0; }, /1 float\(s\) changed outside/, {outside: /sign of zero only/});
strictRejects('named sample did not change', () => {}, /expected sample\(s\) did not change: 50/, {expect: ROW + ' samples=50-51 channels=Hand.L'});
strictRejects('named channel did not change', () => {}, /expected channel\(s\) did not change: bones\.Hand\.R/, {expect: ROW + ' samples=51 channels=Hand.L,Hand.R'});
strictRejects('no change at all', m => bump(m, 2, 51, 4, ref.clips[rowIdx].tracks.bones[51 * 72 + 28] - m.clips[rowIdx].tracks.bones[51 * 72 + 28]), /did not change/);
strictRejects('unknown channel', () => {}, /does not exist in machine-seated-row/, {expect: ROW + ' samples=51 channels=Hand.L,machine-handle'});
strictRejects('sample past the end', () => {}, /sample 103 does not exist/, {expect: ROW + ' samples=51,103 channels=Hand.L'});
strictRejects('phase marker moved', m => { m.clips[rowIdx].phases = [[0, 'Pulling']]; }, /field "phases" differs/);
strictRejects('clip removed', m => { m.clips.splice(0, 1); }, /clip lists differ/);
strictRejects('equipment channel removed', m => { delete m.clips[rowIdx].tracks.equipment.cable; }, /equipment channels differ/);
test('SYNTHETIC', 'strict diff: a tolerance hides only smaller changes and never the count', () => {
  const m = edited(); bump(m, 2, 52, 9, 1e-7);
  const wide = judge(ref, m, EDIT + ' tolerance=1e-6'), tight = judge(ref, m, EDIT + ' tolerance=1e-8');
  must(!wide.errors.length && wide.tolerated.length === 1, 'tolerance=1e-6: ' + (wide.errors.join('; ') || wide.tolerated.length + ' tolerated'));
  must(tight.errors.length === 1 && tight.outside.length === 1, 'tolerance=1e-8 accepted a 1e-7 change');
});
test('SYNTHETIC', 'strict diff: unclear --expect values are errors', () => {
  const cases = [[], ['samples=1', 'channels=a'], [ROW], [ROW, 'samples=51'], [ROW, 'channels=Hand.L'], [ROW, 'samples=x', 'channels=a'], [ROW, 'samples=9-3', 'channels=a'],
    [ROW, 'samples=', 'channels=a'], [ROW, 'samples=1', 'channels='], [ROW, 'samples=1', 'channels=a', 'tolerance=-1'], [ROW, 'samples=1', 'channels=a', 'tolerance='],
    [ROW, 'samples=1', 'samples=2', 'channels=a'], [ROW, 'samples=1', 'channels=a', 'tol=1'], [ROW, '51', 'channels=a']];
  for (const c of cases) { let ok = false; try { D.parseExpect(c); ok = true; } catch {} must(!ok, 'accepted: ' + c.join(' ')); }
  return cases.length + ' rejected';
});
// The real fixture has a root channel and a manifest; edits are made to an in-memory copy.
const REV3 = path.join(ROOT, 'tests/fixtures/bundle-v1/rev3/mobile/bundle.json');
const rev3 = fs.existsSync(REV3) ? C.inlineBundle(C.loadBundleFile(REV3)) : null;
const rev3Clip = (b, id) => b.clips.find(c => c.id === id);
if (!rev3) record('SKIP', 'SYNTHETIC', 'root, manifest and missing-part tests on a copy of the rev3 fixture', rel(REV3) + ' not present');
else {
  test('SYNTHETIC', 'strict diff rejects: root bone changed (rev3 fixture copy)', () => {
    const m = clone(rev3); rev3Clip(m, ROW).tracks.bones.data[51][36 + 4] += .2; rev3Clip(m, ROW).tracks.bones.data[10][9] += 1e-6;
    const j = judge(rev3, m, EDIT);
    must(j.outside.length === 1 && /bones\.root sample 10 /.test(D.describe(j.outside[0])), 'root change not reported: ' + j.errors.join('; '));
    return D.describe(j.outside[0]);
  });
  test('SYNTHETIC', 'strict diff rejects: another mesh in the mutated bundle (rev3 fixture copy)', () => {
    const m = clone(rev3); rev3Clip(m, ROW).tracks.bones.data[51][36 + 4] += .2; m.mesh.assetSha256 = '0'.repeat(64);
    const j = judge(rev3, m, EDIT);
    must(j.errors.some(e => /"mesh" differs/.test(e)), 'mesh change not reported');
  });
  const rootOf = (id, set) => { const m = clone(rev3), c = rev3Clip(m, id); c.tracks.bones.data.forEach((r, i) => set(r, i)); return C.checkRoot(C.validateBundle(m, exercises, {requireAll: false}).clips.get(id), limitsFor(id)); };
  const identity = r => r.splice(0, 12, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0);
  test('SYNTHETIC', 'rejects: seated row exported with an identity root (rev3 fixture copy)', () => { const r = rootOf(ROW, identity); must(/root is identity/.test(r.errors.join()), 'accepted'); return r.errors[0]; });
  test('SYNTHETIC', 'rejects: seated row whose root is identity at one sample only', () => { const r = rootOf(ROW, (x, i) => i === 40 && identity(x)); must(/at sample 40/.test(r.errors.join()), 'accepted'); return r.errors[0]; });
  test('SYNTHETIC', 'rejects: flat bench whose root is not identity', () => { const r = rootOf(BENCH, x => { x[11] += .01; }); must(/bench root is not identity/.test(r.errors.join()), 'accepted'); return r.errors[0]; });
  test('SYNTHETIC', 'rejects: bones without a root channel', () => {
    const m = clone(rev3); S.removeChannel(rev3Clip(m, ROW), 'bones', 'root');
    const r = C.checkRoot(C.validateBundle(m, exercises, {requireAll: false}).clips.get(ROW), limitsFor(ROW));
    must(/no root channel/.test(r.errors.join()), 'accepted'); return r.errors[0];
  });
}

// ---------------------------------------------------------------- 6. bundles on disk
// Discovers bundle.json (+clips.bin), *.clip.json fragments and inline hevy-clips JSON files.
const NEGATIVE = /corrupt|invalid|broken|bad/i;
const requireComplete = argv.includes('--require-complete');
function findBundles(dir, depth = 4) {
  if (!fs.existsSync(dir) || depth < 0) return [];
  return fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).flatMap(e => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return findBundles(f, depth - 1);
    if (!e.name.endsWith('.json') || fs.statSync(f).size > 50e6) return [];
    if (NEGATIVE.test(e.name)) return [f];
    return fs.readFileSync(f, 'utf8').slice(0, 4096).includes('hevy-clip') ? [f] : [];
  });
}
// Moving kit the viewer draws for each lift; written out here so a contract edit cannot weaken it.
const FIVE = ['weight-stack', 'cable', 'cable.L', 'cable.R', 'cable-junction'], HELD = ['dumbbell.L', 'dumbbell.R'];
const REQUIRED_KIT = {'dumbbell-shoulder-press': HELD, 'dumbbell-incline-bench-press': HELD, 'dumbbell-bicep-curl': HELD, 'dumbbell-bench-press': HELD,
  'triceps-rope-pushdown': FIVE, 'machine-seated-row': ['machine', ...FIVE]};
function checkBundleFile(file) {
  const {label, where} = provenance(file);
  if (!fs.existsSync(file)) return void record('FAIL', label, 'bundle file not found: ' + rel(file));
  const name = rel(file), tag = name + ' (' + where + ', sha256 ' + sha(file).slice(0, 12) + ', mtime ' + fs.statSync(file).mtime.toISOString() + ')';
  let loaded, loadError;
  try { loaded = C.loadBundleFile(file); } catch (e) { loadError = e; }
  if (NEGATIVE.test(path.basename(file))) return void test(label, 'rejects corrupt bundle ' + tag, () => {
    if (loadError) return 'load error: ' + loadError.message;
    const v = C.validateAny(loaded, exercises);
    const errs = v.errors.slice();
    if (!errs.length) for (const [id, c] of v.clips) errs.push(...C.checkMotion(c, limitsFor(id), refClips && refClips.get(id)).errors);
    must(errs.length, 'corrupt bundle accepted');
    return errs[0];
  });
  let v;
  test(label, (loaded && loaded.kind === 'fragment' ? 'fragment' : 'bundle') + ' schema, stable IDs, order, 30 fps timing: ' + tag, () => {
    if (loadError) throw loadError;
    v = C.validateAny(loaded, exercises, {requireAll: false});
    must(!v.errors.length, v.errors.join('; '));
    const kinds = [...v.clips.values()].map(c => c.id + ':' + (c.source && c.source.kind || '?'));
    return v.clips.size + ' clip(s) ' + kinds.join(' ') + (v.warnings.length ? '; ' + v.warnings.join('; ') : '');
  });
  if (!v || v.errors.length) return null;
  if (loaded.kind === 'bundle') {
    const missing = STABLE_IDS.filter(id => !v.clips.has(id));
    record(missing.length ? (requireComplete ? 'FAIL' : 'PENDING') : 'PASS', label, 'bundle holds all seven clips: ' + name,
      missing.length ? 'missing ' + missing.join(',') + (requireComplete ? '' : ' (release gate: --require-complete)') : '');
    const j = loaded.json, dir = path.dirname(file);
    if (j.clipsData && j.clipsData.sha256) test(label, 'clips.bin matches clipsData sha256 and byte count: ' + name, () => {
      const f = path.join(dir, j.clipsData.file);
      must(sha(f) === j.clipsData.sha256, 'clips.bin sha256 ' + sha(f) + ' != ' + j.clipsData.sha256);
      must(fs.statSync(f).size === j.clipsData.bytes, 'clips.bin size ' + fs.statSync(f).size + ' != ' + j.clipsData.bytes);
    });
    if (j.mesh && j.mesh.asset) test(label, 'mesh hashes match and the mesh-embedded bench poses equal the golden: ' + name, () => {
      const asset = path.resolve(dir, j.mesh.asset), names = j.mesh.names && path.resolve(dir, j.mesh.names);
      if (j.mesh.assetSha256) must(sha(asset) === j.mesh.assetSha256, rel(asset) + ' sha256 differs from mesh.assetSha256');
      if (names && j.mesh.namesSha256) must(sha(names) === j.mesh.namesSha256, rel(names) + ' sha256 differs from mesh.namesSha256');
      const a = readAsset(asset);
      must(a.sha256 === golden.sha256Float32LE, rel(asset) + ' bench poses sha256 ' + a.sha256 + ' != golden');
      return rel(asset) + ' poses sha256 ' + a.sha256.slice(0, 12);
    });
  }
  for (const [id, c] of v.clips) {
    const kind = c.source && c.source.kind, l = limitsFor(id); // same limits whatever the source
    test(label, 'motion ' + id + ' [source ' + (kind || '?') + '] in ' + name, () => {
      const r = C.checkMotion(c, l, refClips && refClips.get(id));
      must(!r.errors.length, withCause(r.errors, kind === 'procedural-js').join('; '));
      return summary(r.info);
    });
    test(label, 'body transform (root) ' + id + ' in ' + name, () => {
      const r = C.checkRoot(c, l, kinematicsRoot(id));
      must(!r.errors.length, r.errors.join('; '));
      return summary(r.info);
    });
    if (REQUIRED_KIT[id]) test(label, 'required kit objects ' + id + ' in ' + name, () => {
      const missing = REQUIRED_KIT[id].filter(k => !c.equipment[k]);
      must(!missing.length, 'missing ' + missing.join(',') + ': the decoder drops this clip and the viewer plays procedural motion');
      return REQUIRED_KIT[id].join(',');
    });
  }
  if (v.clips.has('dumbbell-bench-press')) test(label, 'approved flat bench equals legacy golden in ' + name, () => 'max delta ' + compareBench(v.clips.get('dumbbell-bench-press')).toExponential(2));
  else record('SKIP', label, 'approved flat bench check in ' + name, 'no dumbbell-bench-press clip');
  return {file, label, loaded, clips: v.clips};
}
function clipDiff(x, y, tol) {
  const tracks = c => {
    const t = [['seconds', [c.seconds]], ['bones', c.bones], ['root', c.root || []], ['morph', c.morph || []]];
    for (const [k, v] of Object.entries(c.activation)) t.push(['activation.' + k, v]);
    for (const [k, v] of Object.entries(c.grips)) t.push(['grips.' + k, v.data]);
    for (const [k, v] of Object.entries(c.equipment)) t.push(['equipment.' + k, v.data]);
    return new Map(t);
  };
  const A = tracks(x), B = tracks(y), out = [];
  for (const k of new Set([...A.keys(), ...B.keys()])) {
    const a = A.get(k), b = B.get(k);
    if (!a || !b || a.length !== b.length) { out.push({track: k, maxDelta: Infinity}); continue; }
    let w = 0; for (let i = 0; i < a.length; i++) w = Math.max(w, Math.abs(a[i] - b[i]));
    if (w > tol) out.push({track: k, maxDelta: w});
  }
  return out;
}
function checkSet(label, files, what, absentStatus, absentNote) {
  if (!files.length) return record(absentStatus, label, 'no hevy-clips bundle under ' + what, absentNote);
  const good = files.map(f => checkBundleFile(f)).filter(Boolean);
  const bundles = good.filter(g => g.loaded.kind === 'bundle'), fragments = good.filter(g => g.loaded.kind === 'fragment');
  const mobile = bundles.filter(b => b.loaded.json.quality === 'mobile'), full = bundles.filter(b => b.loaded.json.quality === 'full');
  if (mobile.length && full.length) for (const m of mobile) {
    const f = full.find(x => path.dirname(path.dirname(x.file)) === path.dirname(path.dirname(m.file))) || (mobile.length === 1 && full.length === 1 ? full[0] : null);
    if (!f) { record('SKIP', m.label, 'cross-quality motion comparison for ' + rel(m.file), 'no full bundle beside it'); continue; }
    test(weakest([m.label, f.label]), 'both quality levels carry identical motion: ' + rel(m.file) + ' vs ' + rel(f.file), () => {
      const d = C.diffBundles(m.loaded, f.loaded, exercises, 0);
      must(!d.changed.size && !d.added.length && !d.removed.length, 'differs: ' + [...d.changed.keys()].concat(d.added, d.removed).join(','));
      const s = D.strictDiff(m.loaded, f.loaded, {crossQuality: true});
      must(!s.floats.length && !s.structure.length, 'exact comparison: ' + s.structure.concat(D.summarize(s.floats)).join('; '));
      return [...m.clips.keys()].join(',') + ' identical after decoding';
    });
  } else record('SKIP', label, 'cross-quality motion comparison under ' + what, 'needs one mobile and one full bundle');
  for (const fr of fragments) for (const [id, c] of fr.clips) {
    // Pair a fragment only with a bundle from the same set (sibling of the fragment's folder).
    const setRoot = f => path.dirname(path.dirname(f));
    const host = bundles.find(b => b.clips.has(id) && setRoot(b.file) === setRoot(fr.file));
    if (!host) { record('SKIP', fr.label, 'fragment ' + rel(fr.file) + ' vs bundle', 'no bundle in the same set carries ' + id); continue; }
    const staging = /staging/.test(fr.file), diffs = clipDiff(c, host.clips.get(id), 1e-6);
    record(diffs.length ? (staging ? 'NOTE' : 'FAIL') : 'PASS', weakest([fr.label, host.label]), 'fragment ' + rel(fr.file) + ' matches ' + id + ' in ' + rel(host.file),
      diffs.length ? diffs.map(x => x.track + ' ' + x.maxDelta.toExponential(1)).join(', ') + (staging ? ' (staging copy, informational)' : '') : '');
  }
}
const explicit = (opt('--bundle') || []).map(f => asBundle(f));
checkSet('FIXTURE', findBundles(path.join(ROOT, 'tests/fixtures/bundle-v1')), 'tests/fixtures/bundle-v1', 'PENDING', 'tests/fixtures/bundle-v1/ not present');
checkSet('PUBLISHED', findBundles(path.join(ROOT, 'blender/exports')), 'blender/exports', 'UNVERIFIED', 'no Blender export under blender/exports/ (expected blender/exports/bundle/<quality>/bundle.json)');
if (explicit.length) checkSet(weakest(explicit.map(f => provenance(f).label)), explicit, 'the --bundle arguments');

// ---------------------------------------------------------------- 7. keyframe trace
// -> {status, label, name, detail, outside, tolerated, published}. Anything that stops the comparison is a FAIL.
function runTrace(paths, expectTokens, io = disk) {
  const files = paths.map(f => asBundle(f, io)), sources = files.map(provenance), label = files.length ? weakest(sources.map(s => s.label)) : 'SCRATCH';
  const out = {status: 'FAIL', label, name: 'keyframe trace requested but not run', detail: '', outside: [], tolerated: [], published: false};
  try {
    if (files.length !== 2) throw Error('--diff needs exactly two paths, got ' + files.length + '; usage: ' + D.USAGE);
    const expect = D.parseExpect(expectTokens), loaded = files.map(f => C.loadBundleFile(f, io.read));
    for (const [i, x] of loaded.entries()) {
      const v = C.validateAny(x, exercises, {requireAll: false}), data = x.json.clipsData;
      must(!v.errors.length, rel(files[i]) + ': ' + v.errors.join('; '));
      if (data && data.sha256) must(sha(path.join(path.dirname(files[i]), data.file), io) === data.sha256, rel(files[i]) + ': clips.bin does not match its manifest sha256');
    }
    const kind = loaded.map(x => { const c = (x.kind === 'fragment' ? [x.json] : x.json.clips).find(c => c.id === expect.clip); return c && c.source && c.source.kind || '?'; });
    out.name = 'keyframe trace: only ' + expect.clip + ' samples ' + expectTokens.find(t => t.startsWith('samples=')).slice(8) + ' channels ' + expect.channels.join(',') +
      ' may differ between ' + files.map(rel).join(' and ');
    const j = D.judge(D.strictDiff(...loaded), expect);
    out.outside = j.outside; out.tolerated = j.tolerated;
    out.published = sources.every(s => s.label === 'PUBLISHED') && kind.every(k => k === 'blender');
    out.status = j.errors.length ? 'FAIL' : 'PASS';
    out.detail = [...j.errors, 'inside the set: ' + (D.summarize(j.inside).join(' | ') || 'nothing') + ' (' + j.inside.length + ' in total)',
      expect.tolerance > 0 ? 'NOT EXACT: tolerance=' + expect.tolerance + ' ignored ' + j.tolerated.length + ' float(s), max ' + D.maxAbs(j.tolerated) : 'exact comparison, tolerance 0',
      'inputs ' + files.map((f, i) => rel(f) + ' [' + sources[i].label + ', ' + sources[i].where + ', source.kind=' + kind[i] + ', sha256 ' + sha(f, io).slice(0, 12) + ']').join(', ')].join('; ');
  } catch (e) { out.detail = String(e && e.message || e); }
  return out;
}
test('SYNTHETIC', 'keyframe trace command: folders work; missing --expect, one path, a missing file or a swapped clips.bin FAIL', () => {
  const dir = path.resolve('/in-memory'), files = new Map(), io = memory(files);
  for (const [d, b] of [['base', ref], ['edit', edited()]]) files.set(path.join(dir, d, 'bundle.json'), JSON.stringify(b));
  const a = path.join(dir, 'base'), b = path.join(dir, 'edit'), good = EDIT.split(' ');
  const ok = runTrace([a, path.join(b, 'bundle.json')], good, io);
  must(ok.status === 'PASS' && ok.label === 'SCRATCH' && !ok.published, 'folder pair: ' + ok.status + ' ' + ok.label + ' ' + ok.detail);
  for (const [why, paths, expect] of [['no --expect', [a, b], null], ['clip only', [a, b], [ROW]], ['one path', [a], good], ['three paths', [a, b, a], good], ['missing file', [a, path.join(dir, 'none')], good], ['same file twice', [a, a], good]])
    must(runTrace(paths, expect, io).status === 'FAIL', why + ' did not FAIL');
  // The same two questions asked of the real disk, read-only.
  must(runTrace([path.join(ROOT, 'no-such-folder'), path.join(ROOT, 'no-such-folder')], good).status === 'FAIL', 'missing file on disk did not FAIL');
  if (rev3) {
    must(asBundle(path.dirname(REV3)) === REV3, 'a real folder is not resolved to its bundle.json');
    files.set(path.join(dir, 'bin', 'bundle.json'), fs.readFileSync(REV3));
    const bytes = fs.readFileSync(path.join(path.dirname(REV3), 'clips.bin')); bytes[bytes.length - 1] ^= 1;
    files.set(path.join(dir, 'bin', 'clips.bin'), bytes);
    const r = runTrace([path.dirname(REV3), path.join(dir, 'bin')], good, io);
    must(r.status === 'FAIL' && /manifest sha256/.test(r.detail), 'changed clips.bin with an old manifest: ' + r.detail);
  }
  return 'labelled SCRATCH';
});
test('LIVE', 'bundle labels follow the file location, not the way it was passed', () => {
  const want = {'blender/exports/bundle/rev2/mobile/bundle.json': 'PUBLISHED', 'blender/exports/bundle/staging/x.clip.json': 'SCRATCH', 'blender/exports/bundle/.prev/a/bundle.json': 'SCRATCH',
    'tests/fixtures/bundle-v1/rev3/mobile/bundle.json': 'FIXTURE', 'evidence/any/bundle.json': 'SCRATCH', 'bundle.json': 'SCRATCH', '../elsewhere/blender/exports/bundle.json': 'SCRATCH'};
  for (const [f, l] of Object.entries(want)) must(provenance(path.join(ROOT, f)).label === l, f + ' is labelled ' + provenance(path.join(ROOT, f)).label);
});
let trace = null;
if (opt('--diff') || opt('--expect')) {
  trace = runTrace(opt('--diff') || [], opt('--expect'));
  for (const f of trace.outside) log('#   OUTSIDE ' + D.describe(f));
  for (const f of trace.tolerated) log('#   TOLERATED ' + D.describe(f));
  for (const l of D.summarize(trace.outside)) log('#   outside, by channel: ' + l);
  record(trace.status, trace.label, trace.name, trace.detail);
}
if (!trace || !trace.published) record('UNVERIFIED', 'PUBLISHED', 'Blender keyframe-trace on published exports under blender/exports/ (disposable scene copy, re-export, diff by clip id)',
  (trace ? 'the trace in this run used ' + trace.label + ' files; ' : '') + 'run with ' + D.USAGE + ' on two blender/exports bundles');

// ---------------------------------------------------------------- 8. decoder (src/clips.js)
// API per the src/clips.js header: createClips(bundle, {exercises, legacyPoses}) and
// makeClipMotion(clips, procedural, {exercises, motionSource}).
const clipsJs = path.join(ROOT, 'src/clips.js');
let dec = null;
if (!fs.existsSync(clipsJs)) record('PENDING', 'LIVE', 'decoder tests', 'src/clips.js not present');
else test('LIVE', 'src/clips.js loads with the production modules (sha256 ' + sha(clipsJs).slice(0, 12) + ')', () => {
  const src = ['inflater', 'decode', 'geom', 'legs', 'back', 'equipment', 'kinematics', 'clips'].map(m => fs.readFileSync(path.join(ROOT, 'src', m + '.js'), 'utf8')).join('\n');
  dec = vm.runInThisContext('(function(names,exercises){\n' + src + '\nreturn {createClips,makeClipMotion,makeMotion};})')([], exercises);
  must(typeof dec.createClips === 'function' && typeof dec.makeClipMotion === 'function', 'createClips/makeClipMotion missing');
});
if (dec) {
  const procedural = dec.makeMotion(legacy.mobile.poses);
  test('SYNTHETIC', 'decoder never throws on corrupt input and drops only the bad clips' + CLOSED, () => {
    const cases = [['truncated JSON', JSON.stringify(ref).slice(0, 4000)], ['wrong schema', {...clone(ref), schema: 'hevy-clips/9'}],
      ['fps 24', {...clone(ref), fps: 24}], ['Y up', {...clone(ref), up: 'Y'}], ['not an object', 42]];
    for (const [name, input] of cases) {
      const c = dec.createClips(input, {exercises});
      must(c.errors.length, name + ': no error reported');
      must(STABLE_IDS.every(id => c.get(id) === null), name + ': a clip was accepted');
    }
    const b = clone(closedRef); b.clips[rowIdx].tracks.bones[50] = NaN; b.clips[3].tracks.activation.deltoid[4] = 1.5;
    const c = dec.createClips(b, {exercises});
    must(c.errors.map(e => e.id).sort().join() === 'dumbbell-bicep-curl,machine-seated-row', 'errors for: ' + c.errors.map(e => e.id + ': ' + e.error).join(' | '));
    must(c.errors.every(e => (e.id === ROW ? /non-finite/ : /deltoid outside/).test(e.error)), 'wrong reason: ' + c.errors.map(e => e.id + ': ' + e.error).join(' | '));
    must(c.get('machine-seated-row') === null && c.get('dumbbell-bicep-curl') === null, 'corrupt clip accepted');
    must(c.get('stretching') && c.get('dumbbell-bench-press'), 'valid clips dropped along with the corrupt ones');
    return cases.length + ' corrupt bundles and 2 corrupt clips rejected; ' + c.errors.map(e => e.id + ': ' + e.error).join(' | ');
  });
  // The uncorrected clips, as the decoder sees them. A rejection is a FAIL here; the copy below does not replace it.
  test('SYNTHETIC', 'decoder accepts all seven uncorrected reference clips', () => {
    const c = dec.createClips(clone(ref), {exercises});
    must(!c.errors.length, 'decoder errors: ' + c.errors.map(e => e.id + ': ' + e.error).join(' | '));
  });
  test('SYNTHETIC', 'decoder: missing clip falls back to procedural motion, present clips play from the bundle' + CLOSED, () => {
    const b = clone(closedRef); b.clips.splice(rowIdx, 1);
    const c = dec.createClips(b, {exercises}), rig = dec.makeClipMotion(c, procedural, {exercises, motionSource: 'clip'});
    must(!c.errors.length, 'decoder rejected seam-closed clips: ' + c.errors.map(e => e.id + ': ' + e.error).join(' | '));
    must(c.get('machine-seated-row') === null, 'missing clip resolved');
    must(rig.source(rowIdx) === 'procedural' && rig.supported(rowIdx), 'row source ' + rig.source(rowIdx));
    must(STABLE_IDS.every((id, e) => e === rowIdx || rig.source(e) === 'clip'), 'other clips not served from the bundle: ' + STABLE_IDS.map((id, e) => rig.source(e)).join(','));
    for (const t of [0, .7, 1.7, 3.4]) {
      const a = rig(rowIdx, t), p = procedural(rowIdx, t);
      must(a && a.bones.every((x, i) => x === p.bones[i]), 'fallback row differs from procedural at t=' + t);
    }
    return 'row -> procedural, six others -> clip';
  });
  test('SYNTHETIC', 'decoder rejects an activation loop that does not close (same defect the independent checker flags)' + CLOSED, () => {
    must(dec.createClips(clone(closedRef), {exercises}).get(ROW), 'control: the copy is rejected before it is changed');
    const b = clone(closedRef), a = b.clips[rowIdx].tracks.activation['pectoralis-major']; a[a.length - 1] = a[0] + .05;
    const c = dec.createClips(b, {exercises});
    must(c.get('machine-seated-row') === null, 'decoder accepted an unclosed activation loop');
    return c.errors.filter(e => e.id === 'machine-seated-row').map(e => e.error).join(' | ');
  });
  test('LIVE', 'decoder: no bundle plus legacy poses plays the golden bench at every sample', () => {
    const clip = dec.createClips(null, {exercises, legacyPoses: legacy.mobile.poses}).get('dumbbell-bench-press');
    must(clip, 'bench not provided from legacy poses');
    let worst = 0;
    for (let f = 0; f < FRAMES; f++) {
      const s = clip.sample(f / 30);
      for (let b = 0; b < 6; b++) for (let col = 0; col < 4; col++) for (let k = 0; k < 3; k++)
        worst = Math.max(worst, Math.abs(s.bones[16 * (b + 1) + 4 * col + k] - golden.poses[f * STRIDE + 4 + b * 12 + col * 3 + k]));
      worst = Math.max(worst, Math.abs(s.morph - golden.poses[f * STRIDE]));
    }
    must(worst < 1e-5, 'deviates ' + worst);
    return 'max delta ' + worst.toExponential(2);
  });
  // Decoder vs independent reader on every real bundle and fragment found (bin tracks inlined first).
  const onDisk = [...new Set([...findBundles(path.join(ROOT, 'tests/fixtures/bundle-v1')), ...findBundles(path.join(ROOT, 'blender/exports')), ...explicit])]
    .filter(f => fs.existsSync(f) && !NEGATIVE.test(path.basename(f))).map(f => [provenance(f).label, f]);
  for (const [label, f] of onDisk) test(label, 'decoder samples equal the independent reader: ' + rel(f), () => {
    const loaded = C.loadBundleFile(f), v = C.validateAny(loaded, exercises, {requireAll: false});
    must(!v.errors.length, v.errors.join('; '));
    const c = dec.createClips(C.inlineBundle(loaded), {exercises});
    // Any decoder error fails this file, also when the independent checker rejects the same clip.
    // The other clips are still compared, so one bad clip hides nothing.
    const problems = [];
    for (const e of c.errors) {
      const clip = e.id && v.clips.get(e.id);
      const strict = clip ? C.checkMotion(clip, limitsFor(e.id), refClips && refClips.get(e.id)).errors : [];
      problems.push('decoder rejected ' + (e.id || 'the bundle') + ': ' + e.error + (!clip ? '' : strict.length ? ' (independent checker rejects it too: ' + strict[0] + ')' : ' (but the independent checks pass it)'));
      if (clip) record('FALLBACK', label, e.id + ' in ' + rel(f) + ' does not play as a clip', 'dropped: ' + e.error);
    }
    let worst = 0;
    for (const [id, clip] of v.clips) {
      if (c.errors.some(e => e.id === id)) continue;
      const d = c.get(id);
      if (!d) { problems.push('decoder dropped ' + id + ' without an error'); continue; }
      if (!(Math.abs(d.duration - clip.seconds) < 1e-9 && d.samples === clip.n)) { problems.push(id + ' timing differs'); continue; }
      for (let i = 0; i < clip.n; i++) {
        const s = d.sample(i / 30);
        for (let b = 0; b < 6; b++) for (let col = 0; col < 4; col++) for (let k = 0; k < 3; k++)
          worst = Math.max(worst, Math.abs(s.bones[16 * (b + 1) + 4 * col + k] - clip.bones[i * 72 + b * 12 + col * 3 + k]));
        if (clip.root) for (let col = 0; col < 4; col++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(s.bones[4 * col + k] - clip.root[i * 12 + col * 3 + k]));
        worst = Math.max(worst, Math.abs(s.morph - clip.morph[i]));
        for (const [name, q] of Object.entries(clip.equipment)) if (q.stride === 12) for (let col = 0; col < 4; col++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(s.equipment[name][4 * col + k] - q.data[i * 12 + col * 3 + k]));
        for (const [ch, data] of Object.entries(clip.activation)) worst = Math.max(worst, Math.abs(s.channels[ch] - data[i]));
        for (const side of ['L', 'R']) { const g = clip.grips[side]; for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(s.grips[side][k] - g.data[g.stride * i + k])); }
      }
    }
    if (!(worst < 1e-5)) problems.push('decoder deviates by ' + worst);
    must(!problems.length, problems.join('; '));
    return [...v.clips.keys()].join(',') + ' max delta ' + worst.toExponential(2);
  });

  // -------------------------------------------------------------- 9. clip selection
  // tests/motion/selection.cjs measures the source from the frames; a fallback is never listed as clip.
  const declared = (fs.readFileSync(clipsJs, 'utf8').match(/DEFAULT_MOTION_SOURCE\s*=\s*'(\w+)'/) || [])[1];
  const pick = (bundle, setting) => S.selection(bundle, setting, legacy.mobile.poses, declared);
  const table = rows => ['clip', 'legacy', 'procedural'].map(a => a + ': ' + (rows.filter(r => r.actual === a).map(r => r.id).join(',') || 'none')).join(' | ');
  const requireClip = opt('--require-clip') || [];
  for (const id of requireClip) if (!STABLE_IDS.includes(id)) record('FAIL', 'LIVE', '--require-clip ' + id, 'not one of the seven exercise IDs');
  test('LIVE', 'default motion source is procedural (changing it is a release decision: update this test with it)', () => { must(declared === 'procedural', 'src/clips.js default is ' + declared); });
  const SETTINGS = [['default (nothing set)', undefined], ['global clip', 'clip'], ['global procedural', 'procedural'], ['per-exercise row=clip', {[ROW]: 'clip'}], ['per-exercise *=clip, row=procedural', {'*': 'clip', [ROW]: 'procedural'}]];
  function checkSelection(label, what, bundle, name, setting, need = []) {
    let got = null;
    test(label, 'selection, ' + name + ': ' + what, () => {
      const s = pick(bundle, setting), present = bundle ? (bundle.clips || [bundle]).map(c => c.id) : [];
      for (const r of s.rows) {
        const want = r.requested !== 'clip' ? 'procedural' : present.includes(r.id) && !s.errors.some(e => e.id === r.id) ? 'clip' : r.id === BENCH ? 'legacy' : 'procedural';
        must(r.actual === want, r.id + ' plays ' + r.actual + ', expected ' + want + (r.reason ? ' (' + r.reason + ')' : ''));
      }
      got = s.rows;
      return 'plays ' + table(got);
    });
    if (!got) return;
    const fell = got.filter(r => r.requested === 'clip' && r.actual !== 'clip');
    if (fell.length) record('FALLBACK', label, 'clip requested but not played, ' + name + ': ' + what, fell.map(r => r.id + ' -> ' + r.actual + ' (' + r.reason + ')').join('; '));
    for (const id of need) { const r = got.find(x => x.id === id); if (r) record(r.actual === 'clip' ? 'PASS' : 'FAIL', label, 'required clip playback of ' + id + ', ' + name + ': ' + what, 'plays ' + r.actual + (r.reason ? ' (' + r.reason + ')' : '')); }
  }
  for (const q of ['mobile', 'full']) {
    let page = null;
    test('LIVE', 'tools/build.cjs ' + q + ' page (built in memory) carries the decoder and a readable clip bundle', () => { page = S.builtPage(q); must(page.hasDecoder, 'page has no clipFor()'); return 'bundle ' + page.file + ', motion setting ' + JSON.stringify(page.setting); });
    if (!page) continue;
    const label = page.file ? provenance(path.join(ROOT, page.file)).label : 'LIVE', what = 'built ' + q + ' page with ' + (page.file || 'no bundle');
    checkSelection(label, what, page.bundle, 'as built (' + JSON.stringify(page.setting) + ')', page.setting, explicit.length ? [] : requireClip);
    if (q === 'mobile') for (const [name, setting] of SETTINGS) checkSelection(label, what, page.bundle, name, setting);
  }
  if (rev3) for (const [name, setting] of SETTINGS) checkSelection('FIXTURE', rel(REV3), rev3, name, setting);
  for (const f of explicit) {
    let b = null;
    try { b = C.inlineBundle(C.loadBundleFile(f)); } catch { continue; } // already a FAIL above
    for (const [name, setting] of SETTINGS) checkSelection(provenance(f).label, rel(f), b, name, setting, name === 'global clip' ? requireClip : []);
  }
  test('SYNTHETIC', 'selection with no bundle at all: bench plays the legacy block, the rest procedural', () => {
    const {rows} = pick(null, 'clip');
    must(rows.every(r => r.actual === (r.id === BENCH ? 'legacy' : 'procedural') && r.reason === 'no clip in the bundle'), table(rows));
    return table(rows);
  });

  // One missing part at a time, always with motionSource 'clip'. The clip must be dropped, the reason
  // must be in clips.errors, and the frames must come from somewhere else.
  const sources = {};
  if (rev3) { sources[ROW] = rev3; sources[BENCH] = rev3; }
  if (closedRef) {
    const b = clone(closedRef), c = rev3Clip(b, PUSHDOWN);
    c.equipment = {type: 'cable', objects: Object.keys(c.tracks.equipment)};
    b.clips = [c]; sources[PUSHDOWN] = b;
  }
  const without = (id, track, channel) => {
    const b = clone(sources[id]), c = rev3Clip(b, id);
    if (channel) S.removeChannel(c, track, channel); else S.removeTrack(c, track);
    return pick(b, 'clip');
  };
  for (const [id, b] of Object.entries(sources)) test('SYNTHETIC', 'selection control: complete ' + id + ' copy plays as a clip' + (id === PUSHDOWN ? CLOSED : ''), () => {
    const r = pick(b, 'clip').rows.find(x => x.id === id); must(r.actual === 'clip', r.actual + ' ' + r.reason);
  });
  if (rev3) {
    test('SYNTHETIC', 'absent clip: row removed from the bundle plays procedural and is reported as absent', () => {
      const b = clone(rev3); b.clips = b.clips.filter(c => c.id !== ROW);
      const s = pick(b, 'clip'), r = s.rows.find(x => x.id === ROW);
      must(r.actual === 'procedural' && r.reason === 'no clip in the bundle', r.actual + ' ' + r.reason);
      return ROW + ' -> FALLBACK to procedural; the decoder itself lists ' + s.errors.length + ' error(s) for it';
    });
    const parts = [...['bones', 'morph', 'activation', 'grips', 'equipment'].map(t => [ROW, t]), [ROW, 'grips', 'L'], [ROW, 'grips', 'R'], ...C.LIMBS.map(l => [ROW, 'bones', l]),
      ...REQUIRED_KIT[ROW].map(k => [ROW, 'equipment', k]), ...REQUIRED_KIT[BENCH].map(k => [BENCH, 'equipment', k])];
    for (const p of parts) missingPart(...p);
    test('SYNTHETIC', 'missing root channel: never silent (dropped with an error, or played with hasRoot=false and the procedural body)', () => {
      const s = without(ROW, 'bones', 'root'), r = s.rows.find(x => x.id === ROW);
      if (r.actual === 'procedural') { must(s.errors.some(e => e.id === ROW), 'dropped without an error'); return 'dropped: ' + r.reason; }
      must(r.hasRoot === false, 'played as a clip but hasRoot is ' + r.hasRoot);
      return 'PARTIAL FALLBACK: arms from the clip, body transform from kinematics.js';
    });
    // The decoder is not required by the contract to reject this; the data check above is the gate.
    const wrong = clone(rev3); for (const row of rev3Clip(wrong, ROW).tracks.bones.data) row.splice(0, 12, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0);
    let r = null;
    test('SYNTHETIC', 'identity root on the row: outcome measured', () => { r = pick(wrong, 'clip').rows.find(x => x.id === ROW); return 'plays ' + r.actual + (r.reason ? ' (' + r.reason + ')' : ''); });
    if (r && r.actual === 'clip') record('NOTE', 'LIVE', 'KNOWN GAP: src/clips.js accepts an identity root for ' + ROW + ' without an error', 'only the body transform check in this suite catches it');
  }
  if (sources[PUSHDOWN]) for (const k of REQUIRED_KIT[PUSHDOWN]) missingPart(PUSHDOWN, 'equipment', k);
  function missingPart(id, track, channel) {
    test('SYNTHETIC', 'missing part: ' + id + ' without ' + track + (channel ? '.' + channel : '') + ' is dropped, named in clips.errors and shown as a fallback' + (id === PUSHDOWN ? CLOSED : ''), () => {
      const s = without(id, track, channel), r = s.rows.find(x => x.id === id), want = id === BENCH ? 'legacy' : 'procedural';
      must(r.actual === want, 'plays ' + r.actual + ' with an incomplete clip');
      const err = s.errors.find(e => e.id === id);
      must(err, 'dropped without an error');
      const part = track === 'equipment' && channel ? 'equipment.' + channel + ' ' : track;
      must(err.error.includes(part), 'error does not name the missing part: ' + err.error);
      return id + ' -> FALLBACK to ' + want + ': ' + err.error;
    });
  }
  test('LIVE', 'contract vocabulary lists the same moving kit as this suite', () => {
    const vocab = JSON.parse(fs.readFileSync(path.join(ROOT, 'blender/contract/vocab-v1.json'), 'utf8')), byClip = vocab.requiredEquipmentByClip;
    if (!byClip) return 'this contract version has no requiredEquipmentByClip; nothing to compare';
    for (const id of [PUSHDOWN, ROW]) must(FIVE.every(k => (byClip[id] || []).includes(k)), id + ' lists ' + byClip[id]);
    return 'requiredEquipmentByClip matches';
  });
}

// ---------------------------------------------------------------- 10. bone names, packed files, split chest
// tests/motion/names-split.cjs. A failure to set the cases up is a FAIL, not a missing section.
try { N.register({test, must, buildReference}); } catch (e) { record('FAIL', 'SYNTHETIC', 'bone name and split chest cases could not be set up', String(e && e.message || e)); }
test('LIVE', 'no source file changed during the run', () => {
  const now = N.sourceHashes(), diff = [...new Set([...tested.keys(), ...now.keys()])].filter(f => tested.get(f) !== now.get(f));
  must(!diff.length, 'changed: ' + diff.join(',')); return tested.size + ' files, sha256 printed at the top';
});

// ---------------------------------------------------------------- summary + evidence
const count = s => results.filter(r => r.status === s).length;
const open = results.filter(r => r.status !== 'PASS' && r.status !== 'FAIL');
if (open.length) {
  log('# Not passed and not failed (explicitly untested here):');
  for (const r of open) log('#   ' + r.status + ' [' + r.label + '] ' + r.name + (r.detail ? ' -- ' + r.detail : ''));
}
log('# ' + ['PASS', 'FAIL', 'FALLBACK', 'SKIP', 'PENDING', 'UNVERIFIED', 'NOTE'].map(s => s + ' ' + count(s)).join(', '));
// Pass/fail per data label, so published results are never conflated with fixtures or scratch copies.
const labels = [...new Set(results.map(r => r.label))];
log('# by label: ' + labels.map(l => l + ' ' + ['PASS', 'FAIL'].map(s => s + ' ' + results.filter(r => r.label === l && r.status === s).length).join('/')).join(', '));
if (!argv.includes('--no-log')) {
  // New timestamped files only; 'wx' refuses to overwrite earlier evidence.
  const dir = path.join(ROOT, 'test-logs');
  fs.mkdirSync(dir, {recursive: true});
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(dir, 'motion-' + stamp + '.log'), lines.join('\n') + '\n', {flag: 'wx'});
  fs.writeFileSync(path.join(dir, 'motion-' + stamp + '.json'), JSON.stringify({when: new Date().toISOString(), node: process.version, argv: argv.map(scrub), results, trace}, null, 1) + '\n', {flag: 'wx'});
  console.log('evidence: ' + rel(path.join(dir, 'motion-' + stamp + '.log')));
}
process.exitCode = count('FAIL') ? 1 : 0;
