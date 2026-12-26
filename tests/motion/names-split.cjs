'use strict';
// Bone names, packed files, borrowed body transform and the split chest.
// Loading this file runs nothing. register({test, must, buildReference}) adds the cases; tests/motion.cjs
// calls it. Everything is built in memory: no file is written, moved or removed.
// Each case asks both readers: the independent one (contract.cjs) and the decoder (src/clips.js).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const C = require('./contract.cjs');
const D = require('./strict-diff.cjs');
const {ROOT, readLegacy} = require('./legacy.cjs');
const {exercises} = require('./reference.cjs');

const ARMS = C.LIMBS, ALL = ['root', ...ARMS];
const ROW = 'machine-seated-row', PUSHDOWN = 'triceps-rope-pushdown', INCLINE = 'dumbbell-incline-bench-press';
const UPPER = 'pectoralis-major-clavicular', LOWER = 'pectoralis-major-sternal', WHOLE = 'pectoralis-major';
const FOUR = [UPPER, 'deltoid', 'triceps-brachii', LOWER];
const NO_NAMES = /bones: track has no bone names/;
const MODULES = ['inflater', 'decode', 'geom', 'legs', 'back', 'equipment', 'kinematics', 'clips'];

// sha256 of every file under src/ plus the page builder, by project-relative path. tests/motion.cjs
// prints it at the start and compares it at the end, so a log says exactly what it tested.
function sourceHashes() {
  const out = new Map(), sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), {withFileTypes: true}).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const f = dir + '/' + e.name;
      if (e.isDirectory()) walk(f); else out.set(f, sha(f));
    }
  };
  walk('src');
  out.set('tools/build.cjs', sha('tools/build.cjs'));
  return out;
}
// Fresh decoder with its own exercise list, clip bundle and motion setting (the page globals).
function decoder(list, poses, clipBundle = null, setting = undefined) {
  const code = MODULES.map(m => fs.readFileSync(path.join(ROOT, 'src', m + '.js'), 'utf8')).join('\n');
  return vm.runInThisContext('(function(names,exercises,asset,clipBundle,clipMotionSource){\n' + code +
    '\nreturn {createClips,makeClipMotion,makeMotion,clipFor};})', {filename: 'src-decoder-modules'})([], list, {poses}, clipBundle, setting);
}

// Neutral clip: every track as {channels, rows}. Arms come from the reference bundle; root is synthetic.
// It is a loop-closed in-memory copy: the last activation sample is set to the first. The uncorrected
// clips fail the 0.001 loop limit and are reported as FAIL by tests/motion.cjs, not here.
function neutral(ref, id, {root = true} = {}) {
  const c = ref.clips.find(x => x.id === id), n = c.samples, t = c.tracks;
  const rows = (parts, stride) => Array.from({length: n}, (_, i) => parts.flatMap(d => Array.from(d.slice(i * stride, (i + 1) * stride), Math.fround)));
  const closed = a => { const b = Array.from(a); b[n - 1] = b[0]; return b; }; // loop-closed copy, see above
  const names = Object.keys(t.activation), kit = Object.keys(t.equipment);
  // A root no other bone resembles, changing over the rep and closing the loop.
  const body = i => { const a = i < n - 1 ? .3 * Math.sin(2 * Math.PI * i / (n - 1)) : 0; return [1, 0, 0, 0, Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a), .01, .02, .03].map(Math.fround); };
  const arms = rows([t.bones], 72);
  return {id, duration: c.duration, samples: n, loop: true, tracks: {
    bones: {channels: root ? ALL.slice() : ARMS.slice(), rows: arms.map((r, i) => root ? [...body(i), ...r] : r)},
    morph: {channels: ['chest'], rows: rows([t.morph], 1)},
    activation: {channels: names, rows: rows(names.map(k => closed(t.activation[k])), 1)},
    grips: {channels: ['L', 'R'], rows: rows([t.grips.L, t.grips.R], 4)},
    equipment: {channels: kit, rows: rows(kit.map(k => t.equipment[k]), 12)}}};
}
const pickBones = (clip, names) => { // keep and order whole bones, moving the data with the names
  const b = clip.tracks.bones, at = names.map(x => b.channels.indexOf(x));
  clip.tracks.bones = {channels: names.slice(), rows: b.rows.map(r => at.flatMap(k => r.slice(12 * k, 12 * k + 12)))};
  return clip;
};
// Neutral clips -> loadBundleFile() shape. unnamed: ids whose bones track carries no channels.
function inline(clips, {unnamed = [], bones, clipBones} = {}) {
  const json = {schema: C.VERSION, fps: 30, up: 'Z', ...(bones ? {bones} : {}), clips: clips.map(c => ({...c, ...(clipBones ? {bones: clipBones} : {}),
    tracks: Object.fromEntries(Object.entries(c.tracks).map(([k, t]) => [k, {...(k === 'bones' && unnamed.includes(c.id) ? {} : {channels: t.channels}), data: t.rows}]))}))};
  return {json, bin: null, kind: 'bundle'};
}
function packed(clips, {unnamed = [], bones} = {}) {
  const floats = [], json = {schema: C.VERSION, fps: 30, up: 'Z', ...(bones ? {bones} : {}), clips: clips.map(c => ({...c, tracks: Object.fromEntries(Object.entries(c.tracks).map(([k, t]) => {
    const width = t.rows[0].length, offset = floats.length * 4;
    for (const r of t.rows) for (const v of r) floats.push(v);
    return [k, {offset, width, stride: width / t.channels.length, ...(k === 'bones' && unnamed.includes(c.id) ? {} : {channels: t.channels})}];
  }))}))};
  const bin = Float32Array.from(floats);
  json.clipsData = {file: 'clips.bin', encoding: 'float32le', bytes: bin.byteLength};
  return {json, bin, kind: 'bundle'};
}
const FORMS = [['inline', inline], ['packed', packed]];

function register({test, must, buildReference}) {
  const ref = buildReference(), poses = readLegacy('mobile').poses, dec = decoder(exercises, poses);
  const decode = b => dec.createClips(structuredClone(b.json), {exercises, ...(b.bin ? {clipsData: b.bin.slice().buffer} : {})});
  const check = b => C.validateAny(b, exercises, {requireAll: false});
  const T = (name, fn) => test('SYNTHETIC', name + ' (loop-closed in-memory copy)', fn);
  // Largest difference between a neutral clip and what each reader returns, over every sample and track.
  function against(clip, b) {
    const v = check(b), c = v.clips.get(clip.id), lib = decode(b), d = lib.get(clip.id);
    must(c, 'independent reader: ' + v.errors.join('; ')); must(d, 'decoder: ' + lib.errors.map(e => e.id + ' ' + e.error).join('; '));
    let own = 0, dc = 0;
    const cmp = (a, x, y) => { own = Math.max(own, Math.abs(a - x)); dc = Math.max(dc, Math.abs(a - y)); };
    for (let i = 0; i < clip.samples; i++) {
      const s = d.sample(i / 30), t = clip.tracks;
      t.bones.channels.forEach((name, k) => { for (let q = 0; q < 12; q++) cmp(t.bones.rows[i][12 * k + q],
        name === 'root' ? c.root[12 * i + q] : c.bones[72 * i + 12 * ARMS.indexOf(name) + q], s.bones[16 * ALL.indexOf(name) + 4 * Math.floor(q / 3) + q % 3]); });
      t.equipment.channels.forEach((name, k) => { for (let q = 0; q < 12; q++) cmp(t.equipment.rows[i][12 * k + q], c.equipment[name].data[12 * i + q], s.equipment[name][4 * Math.floor(q / 3) + q % 3]); });
      t.activation.channels.forEach((name, k) => cmp(t.activation.rows[i][k], c.activation[name][i], s.channels[name]));
      ['L', 'R'].forEach((side, k) => { for (let q = 0; q < 3; q++) cmp(t.grips.rows[i][4 * k + q], c.grips[side].data[4 * i + q], s.grips[side][q]); });
      cmp(t.morph.rows[i][0], c.morph[i], s.morph);
    }
    must(Number.isFinite(own) && Number.isFinite(dc), 'a compared value is missing');
    return {own, dc};
  }
  // The independent reader copies; the decoder interpolates float32 at i/30 s, so allow 1e-6.
  const equal = (clip, b, what) => { const r = against(clip, b); must(r.own === 0, what + ': independent reader off by ' + r.own); must(r.dc <= 1e-6, what + ': decoder off by ' + r.dc); };
  const refused = (b, id, re, what) => {
    const v = check(b), lib = decode(b), err = lib.errors.find(e => e.id === id);
    must(!v.clips.has(id) && v.errors.some(e => re.test(e)), what + ': independent reader said ' + (v.errors.join('; ') || 'accepted'));
    must(lib.get(id) === null && err && re.test(err.error), what + ': decoder said ' + (err ? err.error : 'accepted'));
  };

  // ---- bone names ----
  T('reference bundle names its bones on every clip and the decoder accepts all seven', () => {
    must(ref.clips.length === 7 && ref.clips.every(c => Array.isArray(c.bones) && c.bones.join() === ARMS.join()), 'unnamed reference clip');
    const b = structuredClone(ref); for (const c of b.clips) for (const a of Object.values(c.tracks.activation)) a[a.length - 1] = a[0];
    const lib = dec.createClips(b, {exercises}); must(!lib.errors.length && lib.ids().length === 7, lib.errors.map(e => e.id + ' ' + e.error).join('; '));
  });
  T('unnamed bone tracks are rejected by both readers: seven bones, six arm bones, root plus any five arm bones; inline and packed', () => {
    let n = 0;
    for (const [form, make] of FORMS) for (const names of [ALL, ARMS, ...ARMS.map(gone => ALL.filter(b => b !== gone))]) {
      const b = make([neutral(ref, PUSHDOWN), pickBones(neutral(ref, ROW), names)], {unnamed: [ROW]});
      refused(b, ROW, NO_NAMES, form + ' ' + names.join(',')); must(decode(b).get(PUSHDOWN), form + ': the named clip beside it was dropped too'); n++;
    }
    return n + ' tracks refused';
  });
  T('unnamed bone tracks are rejected in the other encodings too (flat array, base64, typed array)', () => {
    const clip = pickBones(neutral(ref, ROW), ALL.filter(b => b !== 'Hand.R')), flat = clip.tracks.bones.rows.flat();
    const forms = {flat, b64: {dtype: 'f32', b64: Buffer.from(Float32Array.from(flat).buffer).toString('base64')}, typed: Float32Array.from(flat)};
    for (const [k, raw] of Object.entries(forms)) { const b = inline([clip]); b.json.clips[0].tracks.bones = raw; refused(b, ROW, NO_NAMES, k); }
    return Object.keys(forms).join(', ');
  });
  T('root plus five NAMED arm bones is rejected and the missing bone is named', () => {
    for (const [form, make] of FORMS) for (const gone of ARMS) refused(make([pickBones(neutral(ref, ROW), ALL.filter(b => b !== gone))]), ROW, new RegExp('missing.* ' + gone.replace('.', '\\.')), form + ' without ' + gone);
  });
  T('the keyframe diff refuses unnamed bones instead of guessing from the width', () => {
    const b = inline([neutral(ref, ROW)], {unnamed: [ROW]}); let said = 'accepted';
    try { D.strictDiff(b, b); } catch (e) { said = e.message; } must(NO_NAMES.test(said), said); return said;
  });
  T('names listed only on the bundle, or only on the clip, are accepted and give the right values', () => {
    for (const root of [true, false]) { const clip = neutral(ref, ROW, {root}), names = clip.tracks.bones.channels;
      for (const [form, make] of FORMS) equal(clip, make([clip], {unnamed: [ROW], bones: names}), form + ' bundle names');
      equal(clip, inline([clip], {unnamed: [ROW], clipBones: names}), 'inline clip names'); }
  });
  T('a name list that does not fit the track, repeats a bone or has an unknown bone is rejected', () => {
    const clip = neutral(ref, ROW), bad = {'six names for seven bones': ARMS, 'repeated bone': ['root', ...ARMS.slice(0, 5), 'Hand.L'], 'unknown bone': ['root', ...ARMS.slice(0, 5), 'Foot.R']};
    for (const [k, names] of Object.entries(bad)) for (const [form, make] of FORMS) refused(make([clip], {unnamed: [ROW], bones: names}), ROW, /bone/i, form + ' ' + k);
  });
  T('bones in shuffled channel order play the right values', () => {
    const order = ['Hand.R', 'Forearm.L', 'root', 'Upper arm.R', 'Hand.L', 'Upper arm.L', 'Forearm.R'], clip = neutral(ref, ROW), shuffled = pickBones(neutral(ref, ROW), order);
    for (const [form, make] of FORMS) { equal(shuffled, make([shuffled]), form); equal(shuffled, make([shuffled], {unnamed: [ROW], bones: order}), form + ' bundle names'); }
    // Control: the same names over unmoved data must be seen as different.
    const wrong = neutral(ref, ROW); wrong.tracks.bones.channels = order; const r = against(clip, inline([wrong]));
    must(r.own > .1 && r.dc > .1, 'names without their data went unnoticed'); return 'control differs by ' + r.dc.toFixed(2);
  });

  // ---- packed file with several clips ----
  T('every clip of a packed file plays its own values, not only the first', () => {
    const clips = [neutral(ref, INCLINE), neutral(ref, PUSHDOWN), neutral(ref, ROW)], b = packed(clips);
    for (const c of clips) equal(c, b, c.id);
    // Control: the second clip pointed at the first clip's bones.
    const m = packed(clips); m.json.clips[1].tracks.bones.offset = m.json.clips[0].tracks.bones.offset;
    const lib = decode(m), d = lib.get(PUSHDOWN); // the misread rows may also fail the loop check
    if (!d) return clips.length + ' clips; control rejected: ' + lib.errors.map(e => e.error).join('; ');
    const r = against(clips[1], m); must(r.own > .01 && r.dc > .01, 'a wrong offset went unnoticed'); return clips.length + ' clips; control differs by ' + r.dc.toFixed(2);
  });

  // ---- body transform borrowed by a clip without root ----
  T('a clip without root borrows exactly the kinematics.js body, keeps its own arms and is marked hasRoot=false', () => {
    const clip = neutral(ref, ROW, {root: false}), b = inline([clip]), e = exercises.findIndex(x => x.id === ROW), proc = decoder(exercises, poses).makeMotion(poses);
    const lib = decode(b), rig = dec.makeClipMotion(lib, dec.makeMotion(poses), {exercises, motionSource: 'clip'}), page = decoder(exercises, poses, b.json, 'clip').clipFor(ROW);
    must(lib.get(ROW).hasRoot === false && rig.source(e) === 'clip' && page, 'rootless clip does not play');
    for (const i of [0, 17, 50, 80]) { const want = Array.from(proc(e, i / 30).bones.slice(0, 16)); must(want[5] !== 1, 'reference body is not tilted');
      for (const [k, s] of [['makeClipMotion', rig(e, i / 30)], ['clipFor', page.sample(i / 30)]]) {
        must(want.every((x, q) => s.bones[q] === x), k + ' body differs at sample ' + i);
        for (let q = 0; q < 72; q++) must(Math.abs(s.bones[16 * (1 + Math.floor(q / 12)) + 4 * Math.floor(q % 12 / 3) + q % 3] - clip.tracks.bones.rows[i][q]) <= 1e-6, k + ' arm value ' + q + ' differs at sample ' + i); } }
    return '4 samples through both entry points';
  });
  T('a moved clip without root is refused by both entry points; with root it still plays', () => {
    const moved = [exercises[6], ...exercises.slice(0, 6)], play = (root, setting) => { const b = inline([neutral(ref, ROW, {root})]).json, d = decoder(moved, poses, b, setting);
      const rig = d.makeClipMotion(d.createClips(structuredClone(b), {exercises: moved}), d.makeMotion(poses), {exercises: moved, motionSource: setting}); return {source: rig.source(0), frame: rig(0, .5), page: d.clipFor(ROW)}; };
    const bare = play(false, 'clip'), whole = play(true, 'clip'), off = play(true, 'procedural');
    must(bare.source === null && bare.frame === null && bare.page === null, 'moved rootless clip: ' + bare.source + ', page ' + !!bare.page);
    must(whole.source === 'clip' && whole.frame && whole.page, 'moved clip with root does not play');
    must(off.source === null && off.frame === null && off.page === null, "'procedural' played a clip for a moved lift");
  });

  // ---- split chest ----
  const split = (order = FOUR, id = INCLINE) => { const c = neutral(ref, id), a = c.tracks.activation, col = k => a.rows.map(r => r[a.channels.indexOf(k)]), up = col(WHOLE), n = c.samples;
    const data = {[UPPER]: up, [LOWER]: up.map((v, i) => Math.fround(Math.min(1, .52 * v + (i < n - 1 ? .3 * Math.sin(Math.PI * i / (n - 1)) ** 2 : 0)))), [WHOLE]: up, deltoid: col('deltoid'), 'triceps-brachii': col('triceps-brachii')};
    c.tracks.activation = {channels: order.slice(), rows: up.map((_, i) => order.map(k => data[k][i]))}; return c; };
  T('split chest: act is [upper, deltoid, triceps, lower] with the clip\'s own values, whatever the declared order', () => {
    for (const order of [FOUR, [LOWER, 'triceps-brachii', UPPER, 'deltoid']]) for (const [form, make] of FORMS) for (const listed of [false, true]) {
      const c = split(order), b = make([c]), what = form + ' ' + order[0] + (listed ? ' groupChannels' : ''); if (listed) b.json.clips[0].groupChannels = FOUR; equal(c, b, what);
      const d = decode(b).get(INCLINE); must(d.groupChannels.join() === FOUR.join() && d.channels.join() === order.join(), what + ': ' + d.groupChannels);
      let gap = 0;
      for (let i = 0; i < c.samples; i++) { const s = d.sample(i / 30), row = k => c.tracks.activation.rows[i][order.indexOf(k)]; must(s.act.length === 4, 'act has ' + s.act.length + ' values');
        FOUR.forEach((k, q) => must(Math.abs(s.act[q] - row(k)) <= 1e-6, what + ': act[' + q + '] is not ' + k + ' at sample ' + i)); gap = Math.max(gap, Math.abs(s.act[0] - s.act[3])); }
      must(gap > .05, 'upper and lower are too alike for this test');
    }
  });
  T('split chest: one channel alone, a mix with pectoralis-major, or the pair on another lift is rejected by both readers', () => {
    const three = ['deltoid', 'triceps-brachii'], cases = [['lower only', split([...three, LOWER])], ['upper only', split([UPPER, ...three])], ['mixed with the whole chest', split([...FOUR, WHOLE])], ['on the row', split(FOUR, ROW)]];
    for (const [k, c] of cases) for (const [form, make] of FORMS) refused(make([c]), c.id, /pectoralis-major|split chest/, form + ' ' + k);
    return cases.map(c => c[0]).join(', ');
  });
  T('split chest: groupChannels must have upper first and lower fourth', () => {
    for (const g of [FOUR.slice(0, 3), [LOWER, 'deltoid', 'triceps-brachii', UPPER], [UPPER, LOWER, 'triceps-brachii', 'deltoid']]) { const b = inline([split()]); b.json.clips[0].groupChannels = g; refused(b, INCLINE, /groupChannels/, g.join()); }
  });
  T('incline with the single chest channel is still accepted with three values', () => { const c = neutral(ref, INCLINE), b = packed([c]); equal(c, b, 'single'); must(decode(b).get(INCLINE).sample(1).act.length === 3, 'not three values'); });
}
module.exports = {register, sourceHashes};
