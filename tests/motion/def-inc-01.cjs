#!/usr/bin/env node
'use strict';
// DEF-INC-01: independent check of incline upper-chest vs lower-chest activation weighting.
//
//   node tests/motion/def-inc-01.cjs [--bundle path/bundle.json ...] [--no-log]
//
// Independence: this file has its own byte parser for bundle.json + clips.bin (float32 LE via
// DataView) and for inline clip fragments. It does not use tests/motion/contract.cjs,
// blender/contract/*.cjs, src/clips.js or any Blender engineer's checker.
// Assertions for dumbbell-incline-bench-press (per bundle that carries it):
//   - an upper-chest channel and a lower-chest channel exist (names classified below)
//   - every activation value is finite and in 0..1, one value per sample, loop closes (1e-3)
//   - upper dominant: mean(upper) > mean(lower), max(upper) > max(lower), and
//     upper >= lower on at least 80% of samples
//   - reported per channel: min, max, mean, peak time (s), peak phase fraction, phase label
// Flat bench (dumbbell-bench-press) in the same bundle must equal the approved legacy golden
// activation (tests/motion/golden/bench-legacy.json) within 1e-6, and is reported for comparison.
// Provenance: LIVE needs the file under blender/exports/, outside staging and .prev folders, AND the clip's source.kind "blender";
// tests/fixtures/ is FIXTURE; anything else is OTHER. Checker agreement is not release readiness.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const INCLINE = 'dumbbell-incline-bench-press', FLAT = 'dumbbell-bench-press';
const UPPER = /upper[-_. ]?(chest|pec)|clavicular|(pec|pectoralis)[-_. a-z]*upper/i;
const LOWER = /lower[-_. ]?(chest|pec)|sternal|sternocostal|costal|abdominal|(pec|pectoralis)[-_. a-z]*(lower|mid)/i;
const golden = require('./golden/bench-legacy.json');

const argv = process.argv.slice(2);
const rel = f => path.relative(ROOT, path.resolve(f)) || '.';
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const scrub = s => String(s).split(ROOT + path.sep).join('').split(ROOT).join('.').split(os.tmpdir()).join('<tmp>').split(os.homedir()).join('~');
const lines = [], results = [];
const log = s => { s = scrub(s); lines.push(s); console.log(s); };
function record(status, label, name, detail = '') {
  results.push({status, label, name: scrub(name), detail: scrub(detail)});
  log(status.padEnd(10) + ' [' + label + '] ' + name + (detail ? '  -- ' + detail : ''));
}

// ---- own parser -------------------------------------------------------------------------
// Returns [{id, duration, samples, source, phases, activation: Map name -> Float64Array}].
// `read(path) -> Buffer` lets the self-test supply files from memory; the default reads the disk.
function parseFile(file, read = f => fs.readFileSync(f)) {
  const json = JSON.parse(read(file).toString('utf8'));
  const clips = Array.isArray(json.clips) ? json.clips : [json];
  let view = null;
  if (json.clipsData) {
    const bytes = read(path.join(path.dirname(file), json.clipsData.file));
    if (bytes.length !== json.clipsData.bytes) throw Error('clips.bin is ' + bytes.length + ' bytes, bundle.json says ' + json.clipsData.bytes);
    if (json.clipsData.sha256 && sha(bytes) !== json.clipsData.sha256) throw Error('clips.bin sha256 mismatch');
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return {json, clips: clips.map(c => {
    const t = c.tracks && c.tracks.activation;
    if (!t || !Array.isArray(t.channels)) throw Error(c.id + ': activation track has no channel list');
    const n = c.samples, m = t.channels.length, out = new Map(t.channels.map(ch => [ch, new Float64Array(n)]));
    if (n !== Math.round(c.duration * 30) + 1) throw Error(c.id + ': samples ' + n + ' != round(duration*30)+1');
    if ('offset' in t) {
      if (!view) throw Error(c.id + ': binary track without clips.bin');
      if (t.width !== m || t.offset % 4 || t.offset + n * m * 4 > view.byteLength) throw Error(c.id + ': activation track out of range');
      for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) out.get(t.channels[k])[i] = view.getFloat32(t.offset + 4 * (i * m + k), true);
    } else {
      const rows = t.data;
      if (!Array.isArray(rows) || rows.length !== n) throw Error(c.id + ': activation rows != samples');
      rows.forEach((r, i) => { const v = [].concat(r); if (v.length !== m) throw Error(c.id + ': row ' + i + ' width'); v.forEach((x, k) => { out.get(t.channels[k])[i] = typeof x === 'number' ? x : NaN; }); });
    }
    return {id: c.id, duration: c.duration, samples: n, source: c.source || {}, phases: c.phases || [], activation: out};
  })};
}

// ---- statistics and assertions ----------------------------------------------------------
function stats(clip, a) {
  let min = Infinity, max = -Infinity, sum = 0, at = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i]; if (x < min) min = x; if (x > max) { max = x; at = i; } sum += x; }
  const t = at / 30, phase = clip.phases.filter(p => (Array.isArray(p) ? p[0] : p.start) <= t + 1e-9).pop();
  return {min, max, mean: sum / a.length, peakSample: at, peakTime: +t.toFixed(4), peakFraction: +(t / clip.duration).toFixed(4),
    peakPhase: phase ? (Array.isArray(phase) ? phase[1] : phase.name) : null};
}
const fmt = s => 'min ' + s.min.toFixed(3) + ' max ' + s.max.toFixed(3) + ' mean ' + s.mean.toFixed(3) + ' peak ' + s.peakTime + ' s (' + (s.peakFraction * 100).toFixed(1) + '%' + (s.peakPhase ? ', ' + s.peakPhase : '') + ')';
function checkIncline(clip) {
  const errs = [], names = [...clip.activation.keys()];
  for (const [k, a] of clip.activation) {
    if (!a.every(Number.isFinite)) errs.push(k + ': non-finite values');
    else if (a.some(x => x < 0 || x > 1)) errs.push(k + ': outside 0..1');
    else if (Math.abs(a[0] - a[a.length - 1]) > 1e-3) errs.push(k + ': loop does not close (' + Math.abs(a[0] - a[a.length - 1]).toExponential(2) + ')');
  }
  const up = names.filter(n => UPPER.test(n)), low = names.filter(n => LOWER.test(n) && !UPPER.test(n));
  const per = names.map(n => n + ': ' + fmt(stats(clip, clip.activation.get(n)))).join('; ');
  if (!up.length || !low.length) {
    errs.push('no separate upper/lower chest channels (channels: ' + names.join(',') + '); upper-vs-lower weighting cannot be verified');
    return {errs, per};
  }
  const U = clip.activation.get(up[0]), L = clip.activation.get(low[0]), su = stats(clip, U), sl = stats(clip, L);
  let ge = 0; for (let i = 0; i < U.length; i++) if (U[i] >= L[i]) ge++;
  const frac = ge / U.length;
  if (!(su.mean > sl.mean)) errs.push('upper mean ' + su.mean.toFixed(3) + ' <= lower mean ' + sl.mean.toFixed(3));
  if (!(su.max > sl.max)) errs.push('upper peak ' + su.max.toFixed(3) + ' <= lower peak ' + sl.max.toFixed(3));
  if (frac < .8) errs.push('upper >= lower on only ' + (frac * 100).toFixed(0) + '% of samples (need 80%)');
  return {errs, per, summary: up[0] + ' vs ' + low[0] + ': mean ratio ' + (su.mean / sl.mean).toFixed(3) + ', peak ratio ' + (su.max / sl.max).toFixed(3) + ', upper>=lower on ' + (frac * 100).toFixed(0) + '% of samples'};
}
function checkFlat(clip) {
  const map = [[/pec|chest/i, 1], [/delt/i, 2], [/tricep/i, 3]];
  if (clip.samples !== golden.frames) return {errs: ['bench has ' + clip.samples + ' samples, golden ' + golden.frames]};
  let worst = 0; const errs = [];
  for (const [re, k] of map) {
    const name = [...clip.activation.keys()].find(n => re.test(n));
    if (!name) { errs.push('no channel matching ' + re); continue; }
    const a = clip.activation.get(name);
    for (let f = 0; f < golden.frames; f++) worst = Math.max(worst, Math.abs(a[f] - golden.poses[f * golden.stride + k]));
  }
  if (worst > 1e-6) errs.push('bench activation differs from approved legacy golden by ' + worst.toExponential(2));
  const pec = [...clip.activation.keys()].find(n => /pec|chest/i.test(n));
  return {errs, worst, pec: pec && pec + ': ' + fmt(stats(clip, clip.activation.get(pec)))};
}

// ---- discovery and run ------------------------------------------------------------------
function find(dir, depth = 5) {
  if (!fs.existsSync(dir) || depth < 0) return [];
  return fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).flatMap(e => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return find(f, depth - 1);
    return (e.name === 'bundle.json' || e.name.endsWith('.clip.json')) ? [f] : [];
  });
}
const under = (f, ...d) => path.resolve(f).startsWith(path.join(ROOT, ...d) + path.sep);
// Staging and .prev copies are not published, whatever made them (same rule as tests/motion.cjs).
const aside = f => under(f, 'blender', 'exports') && path.relative(path.join(ROOT, 'blender', 'exports'), path.resolve(f)).split(path.sep).some(x => /^(staging|\.prev)/.test(x));
const labelOf = (f, clip) => aside(f) ? 'EXPORT-STAGING' : under(f, 'blender', 'exports') && clip.source.kind === 'blender' ? 'LIVE'
  : under(f, 'tests', 'fixtures') ? 'FIXTURE' : under(f, 'blender', 'exports') ? 'EXPORT-NONBLENDER' : 'OTHER';

function runFile(file, forceLabel) {
  let parsed;
  try { parsed = parseFile(file); } catch (e) { record('FAIL', forceLabel || 'OTHER', 'parse ' + rel(file), e.message); return null; }
  const out = {incline: null, flat: null};
  for (const clip of parsed.clips) {
    const label = forceLabel || labelOf(file, clip), tag = rel(file) + ' [source.kind=' + (clip.source.kind || '?') + ']';
    if (clip.id === INCLINE) {
      const r = checkIncline(clip);
      record(r.errs.length ? 'FAIL' : 'PASS', label, 'DEF-INC-01 incline upper-chest dominance in ' + tag, (r.errs.length ? r.errs.join('; ') + ' | ' : '') + (r.summary ? r.summary + ' | ' : '') + r.per);
      out.incline = {label, clip};
    }
    if (clip.id === FLAT) {
      const r = checkFlat(clip);
      record(r.errs.length ? 'FAIL' : 'PASS', label, 'flat bench activation unchanged vs approved legacy golden in ' + tag, (r.errs.length ? r.errs.join('; ') + ' | ' : 'max delta ' + r.worst.toExponential(2) + ' | ') + (r.pec || ''));
      out.flat = {label, clip};
    }
  }
  if (out.incline && out.flat) {
    const fp = [...out.flat.clip.activation.keys()].find(n => /pec|chest/i.test(n));
    const best = [...out.incline.clip.activation.keys()].filter(n => UPPER.test(n))[0];
    if (fp && best) record('PASS', out.incline.label, 'comparison incline ' + best + ' vs flat ' + fp + ' in ' + rel(file),
      'incline ' + fmt(stats(out.incline.clip, out.incline.clip.activation.get(best))) + ' | flat ' + fmt(stats(out.flat.clip, out.flat.clip.activation.get(fp))) + ' (informational)');
  }
  return out;
}

// Labels depend on the path only, so no file is needed.
function selfTestLabels() {
  const want = {'bundle/rev2/mobile/bundle.json': 'LIVE', 'bundle/staging/x.clip.json': 'EXPORT-STAGING', 'bundle/staging-2/mobile/bundle.json': 'EXPORT-STAGING', 'bundle/.prev/a/bundle.json': 'EXPORT-STAGING'};
  const bad = Object.entries(want).filter(([f, l]) => labelOf(path.join(ROOT, 'blender', 'exports', f), {source: {kind: 'blender'}}) !== l).map(([f]) => f);
  record(bad.length ? 'FAIL' : 'PASS', 'SYNTHETIC', 'self-test: staging and .prev exports are never LIVE', bad.join(', '));
}
// SYNTHETIC self-test: prove the checker separates good, inverted and unsplit incline weighting.
// The files exist only in memory: no folder is created, so none has to be removed.
function selfTest() {
    const files = new Map(), read = f => { if (!files.has(f)) throw Error('not in memory: ' + f); return files.get(f); };
    const n = 91, wave = i => .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1));
    const make = (name, channels, fn) => {
      const d = path.join('in-memory', name);
      const floats = new Float32Array(n * channels.length);
      for (let i = 0; i < n; i++) channels.forEach((_, k) => { floats[i * channels.length + k] = fn(i, k); });
      const buf = Buffer.from(floats.buffer);
      files.set(path.join(d, 'clips.bin'), buf);
      files.set(path.join(d, 'bundle.json'), Buffer.from(JSON.stringify({schema: 'hevy-clips/1', fps: 30, clipsData: {file: 'clips.bin', bytes: buf.length, sha256: sha(buf)},
        clips: [{id: INCLINE, duration: 3, samples: n, source: {kind: 'synthetic'}, phases: [[0, 'Lowering'], [1.56, 'Bottom'], [1.77, 'Pressing']],
          tracks: {activation: {offset: 0, width: channels.length, stride: 1, channels}}}]})));
      return path.join(d, 'bundle.json');
    };
    const cases = [
      ['upper dominant', make('good', ['pectoralis-major-clavicular', 'pectoralis-major-sternal'], (i, k) => k ? .1 + .4 * wave(i) : .15 + .8 * wave(i)), false],
      ['inverted (lower dominant)', make('inverted', ['upper-chest', 'lower-chest'], (i, k) => k ? .15 + .8 * wave(i) : .1 + .4 * wave(i)), true],
      ['single pectoralis channel', make('unsplit', ['pectoralis-major', 'deltoid'], (i, k) => .1 + .5 * wave(i)), true],
      ['upper channel loop not closed', make('seam', ['upper-chest', 'lower-chest'], (i, k) => (k ? .1 : .2) + .5 * wave(i) + (i === n - 1 && !k ? .05 : 0)), true]];
    for (const [name, file, shouldFail] of cases) {
      const r = checkIncline(parseFile(file, read).clips[0]);
      const ok = shouldFail ? r.errs.length > 0 : r.errs.length === 0;
      record(ok ? 'PASS' : 'FAIL', 'SYNTHETIC', 'self-test: checker ' + (shouldFail ? 'rejects ' : 'accepts ') + name, (r.errs[0] || r.summary || '').slice(0, 300));
    }
}

log('# DEF-INC-01 incline upper-chest weighting check ' + new Date().toISOString() + ' node ' + process.version);
selfTest();
selfTestLabels();
const explicit = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === '--bundle') explicit.push(path.resolve(argv[++i]));
const files = [...new Set([...find(path.join(ROOT, 'blender', 'exports')), ...find(path.join(ROOT, 'tests', 'fixtures', 'bundle-v1')), ...explicit])];
const found = files.map(f => [f, runFile(f)]).filter(([, r]) => r);
const liveIncline = found.filter(([, r]) => r.incline && r.incline.label === 'LIVE');
const anyIncline = found.filter(([, r]) => r.incline);
if (!liveIncline.length) record('PENDING', 'LIVE', 'DEF-INC-01 incline upper-chest dominance on a Blender export',
  'blocker: no ' + INCLINE + ' clip with source.kind "blender" under blender/exports/, staging and .prev not counted (' + files.length + ' bundle/fragment files scanned, ' + anyIncline.length + ' with any incline clip); ' +
  'the contract (blender/contract/bundle-v1.md, vocab-v1.json splitChest) defines pectoralis-major-clavicular and pectoralis-major-sternal for the incline; this stays open until a published export carrying both passes this check');
const flats = found.filter(([, r]) => r.flat && r.flat.label === 'LIVE');
if (!flats.length) record('PENDING', 'LIVE', 'flat bench comparison on a Blender export', 'no LIVE ' + FLAT + ' clip found');

const count = s => results.filter(r => r.status === s).length;
const open = results.filter(r => r.status !== 'PASS');
if (open.length) { log('# Not passed:'); for (const r of open) log('#   ' + r.status + ' [' + r.label + '] ' + r.name + (r.detail ? ' -- ' + r.detail : '')); }
log('# ' + ['PASS', 'FAIL', 'SKIP', 'PENDING', 'UNVERIFIED'].map(s => s + ' ' + count(s)).join(', ') + ' | by label: ' +
  [...new Set(results.map(r => r.label))].map(l => l + ' ' + results.filter(r => r.label === l).map(r => r.status[0]).join('')).join(', '));
log('# Checker agreement is not release readiness.');
if (!argv.includes('--no-log')) {
  // Fresh folder via exclusive create: mkdirSync without recursive throws EEXIST; files use 'wx'.
  const parent = path.join(ROOT, 'test-logs');
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, {recursive: true});
  const dir = path.join(parent, 'def-inc-01-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'def-inc-01.log'), lines.join('\n') + '\n', {flag: 'wx'});
  fs.writeFileSync(path.join(dir, 'def-inc-01.json'), JSON.stringify({when: new Date().toISOString(), node: process.version, argv: argv.map(scrub), results}, null, 1) + '\n', {flag: 'wx'});
  console.log('evidence: ' + rel(dir) + '/');
}
process.exitCode = count('FAIL') ? 1 : 0;
