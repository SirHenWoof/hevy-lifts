'use strict';
// Independent validator for "hevy-clips/1". It accepts every encoding seen so far
// so that test results do not depend on which in-flight draft a producer follows:
//   bundle.json + clips.bin   {schema, fps, quality, clipsData:{file,bytes}, clips:[{id, duration,
//                             samples, loop, tracks:{name:{offset,width,stride,channels}}}]}
//                             (blender/contract/read-bundle.cjs)
//   clip fragment             {schema:"hevy-clip-fragment/1", id, duration, tracks:{name:{channels,data:n x width}}}
//   inline arrays             tracks as flat/nested arrays, {dtype:'f32',b64}, {name: track} or [{id,data}]
//                             (src/clips.js createClips)
// Vocabulary: blender/contract/vocab-v1.json. Time in seconds, 30 fps, Z up, metres.
// Bones are 3x4 matrices stored by column (x, y, z axes, origin). A "root" bone is kept apart as
// clip.root (null when absent) and checked by checkRoot(); limb checks use the legacy limb order Upper arm.L, Forearm.L, Hand.L, Upper arm.R, Forearm.R, Hand.R.
const VERSION = 'hevy-clips/1', FRAGMENT = 'hevy-clip-fragment/1', FPS = 30;
const UPPER = .322, FORE = .352;            // frozen rig segment lengths (vocab-v1 segmentLengths)
const LIMBS = ['Upper arm.L', 'Forearm.L', 'Hand.L', 'Upper arm.R', 'Forearm.R', 'Hand.R'];
const CABLE = new Set(['triceps-rope-pushdown', 'machine-seated-row']);
const STACK = /stack|plate|weight|selector/i, SIDE = /(?:[._\- ]|^)(L|R|left|right)$/i;
const RESERVED = new Set(['channels', 'data', 'values', 'offset', 'width', 'stride', 'b64', 'dtype']);

const finite = a => a.every(x => typeof x === 'number' && Number.isFinite(x));
const expectedSamples = s => Math.round(s * FPS) + 1;

// Position extractor for a per-sample record of the given stride.
function positionOf(stride) {
  return {1: (d, i) => [0, 0, d[i]], 3: (d, i) => d.slice(3 * i, 3 * i + 3), 4: (d, i) => d.slice(4 * i, 4 * i + 3),
    7: (d, i) => d.slice(7 * i, 7 * i + 3), 12: (d, i) => d.slice(12 * i + 9, 12 * i + 12),
    16: (d, i) => d.slice(16 * i + 12, 16 * i + 15)}[stride] || null;
}
function b64floats(text) {
  const buf = Buffer.from(String(text), 'base64');
  if (buf.length % 4) throw Error('base64 float data is not a multiple of 4 bytes');
  return Array.from({length: buf.length / 4}, (_, i) => buf.readFloatLE(4 * i));
}
// Decode any single track encoding into {data:number[], channels:string[]|null}.
function decode(raw, ctx) {
  if (raw == null) return null;
  if (ArrayBuffer.isView(raw)) return {data: Array.from(raw), channels: null};
  if (Array.isArray(raw)) return {data: raw.flat(Infinity), channels: null};
  if (typeof raw !== 'object') throw Error('not an array');
  const channels = Array.isArray(raw.channels) ? raw.channels : null;
  if ('offset' in raw && 'width' in raw) {
    if (!ctx.bin) throw Error('binary track but no clips.bin');
    if (raw.offset % 4) throw Error('offset not 4-byte aligned');
    const start = raw.offset / 4, count = ctx.n * raw.width;
    if (start + count > ctx.bin.length) throw Error('track out of range of clips.bin');
    if (channels && raw.width % channels.length) throw Error('width not a multiple of channels');
    return {data: Array.from(ctx.bin.subarray(start, start + count)), channels};
  }
  if (typeof raw.b64 === 'string') {
    if (raw.dtype && !/^(f32|float32)$/.test(raw.dtype)) throw Error('unsupported dtype ' + raw.dtype);
    return {data: b64floats(raw.b64), channels};
  }
  const inner = raw.data !== undefined ? raw.data : raw.values;
  if (inner !== undefined) { const d = decode(inner, ctx); return d && {data: d.data, channels: channels || d.channels}; }
  return null;
}
// One unnamed track with a fixed set of allowed strides.
function single(errors, where, raw, ctx, strides) {
  let d;
  try { d = decode(raw, ctx); } catch (e) { errors.push(where + ': ' + e.message); return null; }
  if (!d) { errors.push(where + ': missing or not an array'); return null; }
  if (!finite(d.data)) { errors.push(where + ': contains NaN, Infinity or non-numbers'); return null; }
  const stride = d.data.length / ctx.n;
  if (!strides.includes(stride)) { errors.push(where + ': length ' + d.data.length + ' is not ' + ctx.n + ' samples x ' + strides.join('|')); return null; }
  return {data: d.data, stride, channels: d.channels};
}
// Named tracks: {name: track}, [{id|name, data}], or {channels:[...], data} interleaved per sample.
function named(errors, where, raw, ctx, strides) {
  const out = new Map();
  if (raw == null) return null;
  const add = (name, r) => { const t = single(errors, where + '.' + name, r, ctx, strides); if (t) out.set(name, t); };
  if (Array.isArray(raw) && raw.length && raw.every(c => c && typeof c === 'object' && !Array.isArray(c))) {
    for (const [i, c] of raw.entries()) {
      const id = c.id ?? c.name;
      if (typeof id !== 'string' || !id) { errors.push(where + '[' + i + ']: id missing'); continue; }
      add(id, c.data !== undefined ? c.data : c.values);
    }
    return out;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.channels)) {
    let d;
    try { d = decode(raw, ctx); } catch (e) { errors.push(where + ': ' + e.message); return out; }
    if (!d || !finite(d.data)) { errors.push(where + ': contains NaN, Infinity or non-numbers'); return out; }
    const m = raw.channels.length, width = d.data.length / ctx.n, stride = width / m;
    if (!Number.isInteger(width) || !strides.includes(stride)) { errors.push(where + ': length ' + d.data.length + ' is not ' + ctx.n + ' samples x ' + m + ' channels x ' + strides.join('|')); return out; }
    if (raw.stride !== undefined && raw.stride !== stride) errors.push(where + ': declared stride ' + raw.stride + ' != ' + stride);
    raw.channels.forEach((name, c) => {
      const data = [];
      for (let i = 0; i < ctx.n; i++) for (let k = 0; k < stride; k++) data.push(d.data[i * width + c * stride + k]);
      out.set(String(name), {data, stride});
    });
    return out;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && !ArrayBuffer.isView(raw) && !Object.keys(raw).some(k => RESERVED.has(k))) {
    for (const [k, v] of Object.entries(raw)) add(k, v);
    return out;
  }
  errors.push(where + ': must be named channels');
  return out;
}
// Bone names come from the track's channels, else from a `bones` list on the clip or bundle. They are
// never guessed from the width: root plus five arm bones is as wide as six arm bones (bundle-v1.md, Tracks).
function limbBones(errors, where, raw, ctx) {
  if (raw == null) { errors.push(where + ': missing or not an array'); return null; }
  const names = Array.isArray(raw.channels) ? raw.channels : ctx.bones;
  if (!Array.isArray(names)) { errors.push(where + ': track has no bone names (channels)'); return null; }
  const odd = names.filter((b, i) => (b !== 'root' && !LIMBS.includes(b)) || names.indexOf(b) !== i);
  if (odd.length) { errors.push(where + ': unknown or repeated bone names ' + odd.join(',')); return null; }
  const missing = LIMBS.filter(b => !names.includes(b));
  if (missing.length) { errors.push(where + ': missing bones ' + missing.join(',')); return null; }
  const width = 12 * names.length, t = single(errors, where, raw, ctx, [width]);
  if (!t) return null;
  if (raw.stride !== undefined && raw.stride !== 12) errors.push(where + ': declared stride ' + raw.stride + ' != 12');
  const pick = b => { const d = [], at = 12 * names.indexOf(b); for (let i = 0; i < ctx.n; i++) d.push(...t.data.slice(width * i + at, width * i + at + 12)); return d; };
  if (names.includes('root')) ctx.root = pick('root');
  const limbs = LIMBS.map(pick), data = [];
  for (let i = 0; i < ctx.n; i++) for (const d of limbs) data.push(...d.slice(12 * i, 12 * i + 12));
  return data;
}
// Split chest (bundle-v1.md): upper and lower come as a pair, never beside pectoralis-major, only on
// the incline press, and a groupChannels list has upper first and lower fourth.
function splitChest(errors, at, id, names, group) {
  const up = 'pectoralis-major-clavicular', low = 'pectoralis-major-sternal', has = [up, low].filter(k => names.includes(k));
  if (!has.length) return;
  if (has.length === 1) errors.push(at + ' activation: ' + has[0] + ' needs its split chest partner');
  if (names.includes('pectoralis-major')) errors.push(at + ' activation: pectoralis-major beside the split chest channels');
  if (id !== 'dumbbell-incline-bench-press') errors.push(at + ' activation: split chest channels are not defined for this lift');
  if (group !== undefined && !(Array.isArray(group) && group[0] === up && group[3] === low)) errors.push(at + ': groupChannels must have ' + up + ' first and ' + low + ' fourth');
}

// A lift without equipment (bundle-v1.md, Clip fields: type "none"): no objects, no channels and no data at all.
// Anything else, such as data without channels or a lift that names equipment, goes through named() and its checks.
function bareKit(clip, raw) {
  const kit = clip.equipment, empty = a => Array.isArray(a) && a.length === 0;
  if (!kit || kit.type !== 'none' || !empty(kit.objects) || !raw || typeof raw !== 'object' || !empty(raw.channels)) return false;
  return 'offset' in raw ? raw.width === 0 && raw.data === undefined && raw.b64 === undefined : Array.isArray(raw.data) && raw.data.flat(Infinity).length === 0;
}

// Normalise one clip. Returns the clip or null (errors appended).
function normalizeClip(clip, at, errors, warnings, {bin, exercises, bones: listed}) {
  const id = clip.id;
  if ('fps' in clip && clip.fps !== FPS) errors.push(at + ': fps ' + clip.fps);
  const seconds = clip.duration ?? clip.seconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) { errors.push(at + ': seconds invalid'); return null; }
  const n = expectedSamples(seconds);
  if ('samples' in clip && clip.samples !== n) errors.push(at + ': samples ' + clip.samples + ' != round(seconds*30)+1 = ' + n);
  const ex = exercises.find(e => e.id === id);
  if (ex && Math.abs(ex.duration - seconds) > 1e-9) errors.push(at + ': seconds ' + seconds + ' differs from workout duration ' + ex.duration);
  const t = clip.tracks || {}, before = errors.length, ctx = {n, bin, bones: Array.isArray(clip.bones) ? clip.bones : listed};
  const bones = limbBones(errors, at + ' bones', t.bones, ctx);
  let morph = null;
  if (t.morph != null) {
    const m = t.morph && typeof t.morph === 'object' && !Array.isArray(t.morph) && !ArrayBuffer.isView(t.morph) && !Object.keys(t.morph).some(k => RESERVED.has(k)) ? Object.values(t.morph)[0] : t.morph;
    const mm = t.morph && Array.isArray(t.morph.channels) ? named(errors, at + ' morph', t.morph, ctx, [1]) : null;
    morph = mm ? (mm.values().next().value || {}).data : (single(errors, at + ' morph', m, ctx, [1]) || {}).data;
  } else errors.push(at + ' morph: missing');
  const activation = {};
  const act = named(errors, at + ' activation', t.activation, ctx, [1]);
  if (!act || !act.size) errors.push(at + ': activation must be an object of named channels');
  else for (const [name, a] of act) {
    if (a.data.some(x => x < 0 || x > 1)) errors.push(at + ' activation.' + name + ': outside 0..1');
    activation[name] = a.data;
  }
  splitChest(errors, at, id, act ? [...act.keys()] : [], clip.groupChannels);
  const grips = {};
  const g = t.grips && (Array.isArray(t.grips.channels) || Array.isArray(t.grips)) ? named(errors, at + ' grips', t.grips, ctx, [3, 4, 12]) : null;
  for (const side of ['L', 'R']) {
    const s = g ? g.get(side) : single(errors, at + ' grips.' + side, t.grips && t.grips[side], ctx, [3, 4, 12]);
    if (!s) { if (g) errors.push(at + ' grips.' + side + ': missing'); continue; }
    if (s.stride === 4) for (let i = 0; i < n; i++) if (s.data[4 * i + 3] < 0 || s.data[4 * i + 3] > 1) { errors.push(at + ' grips.' + side + ': contact outside 0..1'); break; }
    grips[side] = s;
  }
  const equipment = {};
  for (const [name, q] of (bareKit(clip, t.equipment) ? [] : named(errors, at + ' equipment', t.equipment || {}, ctx, [1, 3, 7, 12, 16]) || [])) equipment[name] = q;
  let times = null;
  if (clip.times != null) {
    times = Array.isArray(clip.times) ? clip.times.flat(Infinity) : null;
    if (!times || times.length !== n || !finite(times)) errors.push(at + ': times must hold ' + n + ' numbers');
    else if (times.some((x, i) => Math.abs(x - i / FPS) > 1e-6)) errors.push(at + ': times are not i/30 s');
    else if (Math.abs(times[n - 1] - seconds) > 1e-6) errors.push(at + ': last time != seconds');
  }
  for (const p of Array.isArray(clip.phases) ? clip.phases : []) {
    const start = Array.isArray(p) ? p[0] : p && (p.unit === 'fraction' ? p.start * seconds : p.start);
    if (!(start >= 0 && start <= seconds)) { errors.push(at + ': phase marker ' + JSON.stringify(p) + ' outside 0..' + seconds + ' s'); break; }
  }
  if (errors.length !== before) return null;
  return {id, seconds, n, loop: clip.loop !== false, bones, root: ctx.root || null, morph, activation, grips, equipment, times,
    phases: clip.phases, approved: clip.approved, source: clip.source};
}

// Whole bundle: schema, fps, Z-up, stable IDs, order, completeness, each clip normalised.
// `bin` is the Float32Array of clips.bin when the bundle uses binary tracks.
function validateBundle(bundle, exercises, {requireAll = true, bin = null} = {}) {
  const errors = [], warnings = [], clips = new Map();
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return {errors: ['bundle is not an object'], warnings, clips};
  const version = bundle.schema ?? bundle.version ?? bundle.format;
  if (version !== VERSION) errors.push('version ' + JSON.stringify(version) + ' is not ' + VERSION);
  if (bundle.fps !== FPS) errors.push('fps ' + JSON.stringify(bundle.fps) + ' is not ' + FPS);
  for (const key of ['up', 'upAxis']) if (key in bundle && String(bundle[key]).toUpperCase() !== 'Z') errors.push(key + ' is not Z');
  if ('timeUnit' in bundle && !/^(s|sec|seconds)$/.test(bundle.timeUnit)) errors.push('timeUnit is not seconds');
  if (bundle.clipsData && bin && bundle.clipsData.bytes !== bin.length * 4) errors.push('clips.bin size ' + bin.length * 4 + ' != clipsData.bytes ' + bundle.clipsData.bytes);
  const list = Array.isArray(bundle.clips) ? bundle.clips
    : bundle.clips && typeof bundle.clips === 'object' ? Object.entries(bundle.clips).map(([id, c]) => ({id, ...c})) : null;
  if (!list) return {errors: errors.concat('clips missing'), warnings, clips};
  const known = exercises.map(e => e.id), seen = [];
  for (const [k, clip] of list.entries()) {
    const id = clip && clip.id, at = 'clip[' + k + '] ' + id;
    if (typeof id !== 'string') { errors.push(at + ': id missing'); continue; }
    if (seen.includes(id)) { errors.push(at + ': duplicate id'); continue; }
    seen.push(id);
    if (!known.includes(id)) { errors.push(at + ': id not in src/workout.json'); continue; }
    const c = normalizeClip(clip, at, errors, warnings, {bin, exercises, bones: bundle.bones});
    if (c) clips.set(id, c);
  }
  const order = known.filter(id => seen.includes(id));
  if (seen.filter(id => known.includes(id)).join() !== order.join()) errors.push('clip order differs from src/workout.json: ' + seen.join(','));
  const missing = known.filter(id => !seen.includes(id));
  if (missing.length) (requireAll ? errors : warnings).push('missing clips: ' + missing.join(','));
  return {errors, warnings, clips};
}
// Single-clip fragment (export staging): same clip checks, no bundle-level ID set checks.
function validateFragment(fragment, exercises) {
  const errors = [], warnings = [], clips = new Map();
  if (!fragment || fragment.schema !== FRAGMENT) return {errors: ['schema is not ' + FRAGMENT], warnings, clips};
  if (!exercises.some(e => e.id === fragment.id)) return {errors: ['id ' + fragment.id + ' not in src/workout.json'], warnings, clips};
  const c = normalizeClip(fragment, 'fragment ' + fragment.id, errors, warnings, {exercises});
  if (c) clips.set(c.id, c);
  return {errors, warnings, clips};
}
// Load a bundle from disk: a bundle.json (+ its clips.bin), a fragment, or an inline JSON file.
// `read(path) -> Buffer` lets self-tests supply files from memory; the default reads the disk.
function loadBundleFile(file, read = f => require('node:fs').readFileSync(f)) {
  const path = require('node:path');
  const json = JSON.parse(read(file).toString('utf8'));
  let bin = null;
  if (json && json.clipsData && json.clipsData.file) {
    const buf = read(path.join(path.dirname(file), json.clipsData.file));
    if (buf.length % 4) throw Error('clips.bin length not a multiple of 4');
    bin = new Float32Array(buf.length / 4);
    for (let i = 0; i < bin.length; i++) bin[i] = buf.readFloatLE(4 * i);
  }
  return {json, bin, kind: json && json.schema === FRAGMENT ? 'fragment' : 'bundle'};
}
// Replace binary track references with inline {channels, data: rows} (decoder-friendly copy).
function inlineBundle(loaded) {
  const b = structuredClone(loaded.json);
  if (!loaded.bin) return b;
  for (const c of b.clips) for (const [k, t] of Object.entries(c.tracks)) {
    const rows = [];
    for (let i = 0; i < c.samples; i++) rows.push(Array.from(loaded.bin.subarray(t.offset / 4 + i * t.width, t.offset / 4 + (i + 1) * t.width)));
    c.tracks[k] = {channels: t.channels, data: rows};
  }
  delete b.clipsData;
  return b;
}
function validateAny(loaded, exercises, opts = {}) {
  return loaded.kind === 'fragment' ? validateFragment(loaded.json, exercises) : validateBundle(loaded.json, exercises, {...opts, bin: loaded.bin});
}

// ---- Motion helpers on a normalised clip -------------------------------------------------
const joint = (c, i, b) => c.bones.slice(i * 72 + b * 12 + 9, i * 72 + b * 12 + 12);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const range = a => Math.max(...a) - Math.min(...a);
function corr(x, y) {
  const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let s = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; }
  return sx && sy ? s / Math.sqrt(sx * sy) : 0;
}
// Circular lag (fraction of a cycle, -0.5..0.5) that best aligns signal a onto b.
function phaseLag(a, b) {
  const m = a.length - 1; // drop the duplicated loop endpoint
  let best = -2, lag = 0;
  for (let k = 0; k < m; k++) {
    const r = corr(a.slice(0, m).map((_, i) => a[(i + k) % m]), b.slice(0, m));
    if (r > best) { best = r; lag = k; }
  }
  return {lag: (lag > m / 2 ? lag - m : lag) / m, r: best};
}
// Hand (wrist) displacement from the first sample, both sides averaged.
function handTravel(c) {
  const out = [];
  for (let i = 0; i < c.n; i++) out.push((len(sub(joint(c, i, 2), joint(c, 0, 2))) + len(sub(joint(c, i, 5), joint(c, 0, 5)))) / 2);
  return out;
}
const primary = c => Object.entries(c.activation).sort((a, b) => range(b[1]) - range(a[1]))[0];

// Per-clip motion checks. `lim` comes from tests/motion/limits.json, `ref` is an optional
// procedural reference clip for the same exercise (production JS), used for phase alignment.
function checkMotion(c, lim, ref) {
  const errors = [], info = {};
  const seam = lim.seamEpsilon;
  if (c.loop) {
    const last = c.n - 1, tracks = [['bones', c.bones, 72], ['root', c.root, 12], ['morph', c.morph, 1]];
    for (const [k, v] of Object.entries(c.activation)) tracks.push(['activation.' + k, v, 1]);
    for (const [k, v] of Object.entries(c.grips)) tracks.push(['grips.' + k, v.data, v.stride]);
    for (const [k, v] of Object.entries(c.equipment)) tracks.push(['equipment.' + k, v.data, v.stride]);
    for (const [name, d, s] of tracks) {
      if (!d) continue;
      let worst = 0;
      for (let j = 0; j < s; j++) worst = Math.max(worst, Math.abs(d[j] - d[last * s + j]));
      if (worst > seam) errors.push('loop seam ' + name + ' first/last differ by ' + worst.toExponential(2));
    }
  }
  // Segment lengths and rotation sanity
  let lenErr = 0, lenSpread = 0, ortho = 0;
  for (const [a, b, L] of [[0, 1, UPPER], [1, 2, FORE], [3, 4, UPPER], [4, 5, FORE]]) {
    const d = [];
    for (let i = 0; i < c.n; i++) d.push(len(sub(joint(c, i, b), joint(c, i, a))));
    lenErr = Math.max(lenErr, ...d.map(x => Math.abs(x - L))); lenSpread = Math.max(lenSpread, range(d));
  }
  for (let i = 0; i < c.n; i++) for (let b = 0; b < 6; b++) {
    const o = i * 72 + b * 12, ax = [0, 1, 2].map(k => c.bones.slice(o + 3 * k, o + 3 * k + 3));
    for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++)
      ortho = Math.max(ortho, Math.abs(ax[p][0] * ax[q][0] + ax[p][1] * ax[q][1] + ax[p][2] * ax[q][2] - (p === q)));
  }
  Object.assign(info, {lenErrMm: lenErr * 1e3, lenSpreadMm: lenSpread * 1e3, ortho});
  if (lenErr > lim.lengthTolerance) errors.push('segment length off rig by ' + (lenErr * 1e3).toFixed(2) + ' mm');
  if (lenSpread > lim.lengthSpread) errors.push('segment length varies by ' + (lenSpread * 1e3).toFixed(2) + ' mm');
  if (ortho > lim.orthoTolerance) errors.push('bone axes not orthonormal (' + ortho.toExponential(1) + ')');
  // Left/right mirror symmetry about x = 0
  let sym = 0;
  for (let i = 0; i < c.n; i++) for (let b = 0; b < 3; b++) {
    const l = joint(c, i, b), r = joint(c, i, b + 3);
    sym = Math.max(sym, Math.hypot(l[0] + r[0], l[1] - r[1], l[2] - r[2]));
  }
  info.symmetryMm = sym * 1e3;
  if (sym > lim.symmetryTolerance) errors.push('left/right hands not mirrored, worst ' + (sym * 1e3).toFixed(1) + ' mm');
  // Speeds and per-frame velocity jumps, including across the loop seam
  const pts = i => [0, 1, 2, 3, 4, 5].map(b => joint(c, i, b));
  const vel = i => pts(i + 1).map((p, b) => sub(p, pts(i)[b]));
  let vmax = 0, jump = 0, prev = null;
  for (let i = 0; i < c.n - 1; i++) {
    const v = vel(i);
    vmax = Math.max(vmax, ...v.map(len));
    if (prev) jump = Math.max(jump, ...v.map((x, b) => len(sub(x, prev[b]))));
    prev = v;
  }
  if (c.loop && c.n > 2) jump = Math.max(jump, ...vel(0).map((x, b) => len(sub(x, vel(c.n - 2)[b]))));
  Object.assign(info, {peakSpeed: vmax * FPS, velocityJumpMm: jump * 1e3});
  if (vmax * FPS > lim.maxJointSpeed) errors.push('joint speed ' + (vmax * FPS).toFixed(2) + ' m/s > ' + lim.maxJointSpeed);
  if (jump > lim.maxVelocityJump) errors.push('per-frame velocity jump ' + (jump * 1e3).toFixed(2) + ' mm (discontinuity or seam pop)');
  // Range of motion per exercise
  const travel = handTravel(c), peak = Math.max(...travel);
  info.handTravel = peak;
  if (peak < lim.handTravel[0] || peak > lim.handTravel[1]) errors.push('hand travel ' + peak.toFixed(3) + ' m outside ' + lim.handTravel.join('..'));
  for (let i = 0; i < c.n; i++) for (const b of [2, 5]) if (joint(c, i, b)[2] < lim.minHandHeight) { errors.push('hand below ' + lim.minHandHeight + ' m at sample ' + i); i = c.n; break; }
  // Grips stay attached to the hands; equipment per side stays attached to grips
  // Attachment is measured in the hand bone's local frame (catches sliding, not only distance change).
  const local = (i, bone, p) => {
    const o = i * 72 + bone * 12, d = sub(p, c.bones.slice(o + 9, o + 12));
    return [0, 1, 2].map(k => c.bones[o + 3 * k] * d[0] + c.bones[o + 3 * k + 1] * d[1] + c.bones[o + 3 * k + 2] * d[2]);
  };
  const drift = (bone, data, at, held = () => true) => {
    const L = [], D = [];
    for (let i = 0; i < c.n; i++) { if (!held(i)) continue; const p = at(data, i); L.push(local(i, bone, p)); D.push(len(sub(p, joint(c, i, bone)))); }
    return L.length ? {slide: Math.max(...[0, 1, 2].map(k => range(L.map(v => v[k])))), dist: range(D)} : {slide: 0, dist: 0};
  };
  let grip = 0, gripDist = 0;
  for (const [side, bone] of [['L', 2], ['R', 5]]) {
    // Attachment is enforced while the grip reports contact (stride 4: [x, y, z, contact]).
    const g = c.grips[side], held = g.stride === 4 ? i => g.data[4 * i + 3] >= .5 : undefined;
    const r = drift(bone, g.data, positionOf(g.stride), held);
    grip = Math.max(grip, r.slide); gripDist = Math.max(gripDist, r.dist);
    for (const [name, q] of Object.entries(c.equipment)) {
      const m = name.match(SIDE);
      if (!m || q.stride === 1 || m[1][0].toUpperCase() !== side) continue;
      // Rope/cable strands (vocab-v1) span their z axis; the hand holds the far end.
      const end = /^cable/i.test(name) && q.stride === 12 ? (d, i) => [0, 1, 2].map(k => d[12 * i + 9 + k] + d[12 * i + 6 + k]) : positionOf(q.stride);
      const e = drift(bone, q.data, end, held);
      if (e.slide > lim.gripDrift) errors.push('equipment.' + name + ' drifts ' + (e.slide * 1e3).toFixed(1) + ' mm from hand/grip ' + side);
    }
  }
  Object.assign(info, {gripDriftMm: grip * 1e3, gripDistanceMm: gripDist * 1e3});
  if (gripDist > lim.gripDrift) errors.push('hand-to-grip distance varies by ' + (gripDist * 1e3).toFixed(1) + ' mm');
  if (grip > lim.gripDrift) errors.push('hand-to-grip offset slides by ' + (grip * 1e3).toFixed(1) + ' mm in the hand frame');
  // Weight stack follows the handle for cable movements
  if (CABLE.has(c.id)) {
    const stack = Object.entries(c.equipment).find(([k]) => STACK.test(k));
    if (!stack) errors.push('cable movement has no stack track (name matching ' + STACK + ')');
    else {
      const at = positionOf(stack[1].stride), z = [];
      for (let i = 0; i < c.n; i++) z.push(at(stack[1].data, i)[2]);
      const r = corr(z, travel);
      Object.assign(info, {stackTravel: range(z), stackCorr: r});
      if (range(z) < lim.minStackTravel) errors.push('stack travel ' + range(z).toFixed(3) + ' m < ' + lim.minStackTravel);
      if (r < lim.minStackCorr) errors.push('stack does not follow handle (corr ' + r.toFixed(2) + ')');
    }
  }
  // Activation: changes during the rep and stays phase-aligned with the motion
  const [pname, pact] = primary(c);
  info.activationRange = range(pact);
  if (range(pact) < lim.minActivationRange) errors.push('activation ' + pname + ' changes only ' + range(pact).toFixed(2));
  const own = phaseLag(pact, travel); info.activationLag = own.lag;
  if (ref) {
    const refLag = phaseLag(primary(ref)[1], handTravel(ref)).lag;
    let d = Math.abs(own.lag - refLag); d = Math.min(d, 1 - d);
    info.activationLagVsRef = d;
    if (d > lim.maxPhaseShift) errors.push('activation phase shifted ' + (d * 100).toFixed(0) + '% of a cycle against the motion (ref ' + refLag.toFixed(2) + ', clip ' + own.lag.toFixed(2) + ')');
  }
  return {errors, info};
}

// Body transform. The flat bench is authored lying down, so its root is identity; every other lift
// must tilt or lift the body, and an identity root there would play it lying flat (bundle-v1.md,
// bones[0]). `ref` is the kinematics.js root as n x 12 floats, used for the printed distance only.
function checkRoot(c, lim, ref) {
  const errors = [], info = {}, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  if (!c.root) return {errors: ['bones have no root channel (the contract requires it)'], info};
  let least = Infinity, most = 0, at = 0, off = 0, ortho = 0;
  for (let i = 0; i < c.n; i++) {
    const m = c.root.slice(12 * i, 12 * i + 12), d = Math.max(...m.map((x, k) => Math.abs(x - I[k])));
    if (d < least) { least = d; at = i; }
    most = Math.max(most, d);
    if (ref) off = Math.max(off, ...m.map((x, k) => Math.abs(x - ref[12 * i + k])));
    for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) ortho = Math.max(ortho, Math.abs([0, 1, 2].reduce((s, k) => s + m[3 * p + k] * m[3 * q + k], 0) - (p === q)));
  }
  Object.assign(info, {rootFromIdentityMin: least, rootFromIdentityMax: most});
  if (ref) info.rootVsKinematics = off;
  if (ortho > lim.orthoTolerance) errors.push('root axes not orthonormal (' + ortho.toExponential(1) + ')');
  if (c.id === 'dumbbell-bench-press') { if (most > lim.benchRootTolerance) errors.push('flat bench root is not identity (off by ' + most.toExponential(2) + ')'); }
  else if (least < lim.minRootFromIdentity) errors.push('root is identity (within ' + least.toExponential(2) + ' at sample ' + at + ') but ' + c.id + ' is not lying on the flat bench');
  return {errors, info};
}

// Diff two bundles clip by clip. a/b are bundle JSON objects or loadBundleFile() results.
// Returns {changed: Map id -> [{track, maxDelta, index}], added, removed}.
function diffBundles(a, b, exercises, tolerance = 0) {
  const clipsOf = x => (x && x.json && 'kind' in x ? validateAny(x, exercises, {requireAll: false}) : validateBundle(x, exercises, {requireAll: false})).clips;
  const A = clipsOf(a), B = clipsOf(b);
  const changed = new Map(), names = c => {
    const t = [['seconds', [c.seconds]], ['bones', c.bones], ['root', c.root || []], ['morph', c.morph || []]];
    for (const [k, v] of Object.entries(c.activation)) t.push(['activation.' + k, v]);
    for (const [k, v] of Object.entries(c.grips)) t.push(['grips.' + k, v.data]);
    for (const [k, v] of Object.entries(c.equipment)) t.push(['equipment.' + k, v.data]);
    return new Map(t);
  };
  for (const [id, ca] of A) {
    if (!B.has(id)) continue;
    const ta = names(ca), tb = names(B.get(id)), diffs = [];
    for (const k of new Set([...ta.keys(), ...tb.keys()])) {
      const x = ta.get(k), y = tb.get(k);
      if (!x || !y || x.length !== y.length) { diffs.push({track: k, maxDelta: Infinity, sample: -1}); continue; }
      let worst = 0, at = -1;
      for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (d > worst) { worst = d; at = i; } }
      if (worst > tolerance) diffs.push({track: k, maxDelta: worst, index: at});
    }
    if (diffs.length) changed.set(id, diffs);
  }
  return {changed, compared: [...A.keys()].filter(k => B.has(k)), added: [...B.keys()].filter(k => !A.has(k)), removed: [...A.keys()].filter(k => !B.has(k))};
}

module.exports = {decode, RESERVED, checkRoot, inlineBundle, VERSION, FRAGMENT, LIMBS, normalizeClip, validateFragment, validateAny, loadBundleFile, VERSION_KEYS: ['schema', 'version', 'format'], FPS, UPPER, FORE, CABLE, expectedSamples, validateBundle, checkMotion, diffBundles, phaseLag, handTravel, corr, joint};
