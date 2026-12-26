#!/usr/bin/env node
'use strict';
// DEF-INC-01 (extension): per-vertex, per-frame check of incline upper vs lower chest weighting
// against the viewer's live rule, with an independent parser and computation.
//
//   node tests/motion/def-inc-01-vertex.cjs [--no-log]
//
// Independence: own parser for the mesh asset bytes (gzip + header + 91x76 poses + per-part mesh
// streams, legacy layout of blender/export_*.py) and for bundle.json/clips.bin; own weight
// computation from constants extracted out of the LIVE src/geom.js source line. The production
// viewer (src/geom.js assemble) is used only as a comparison oracle, never as the computation.
// It does not use the activation verifier, the export validator or tests/motion/contract.cjs.
//
// Upper/lower chest classification (independent of the rule): chest-group vertices in the
// head-ward third / foot-ward third of the chest's extent along the body axis; the head direction
// is derived from the Head part centroid, not assumed.
// Statuses: PASS, FAIL, PENDING (missing input), UNVERIFIED (input present, format not checkable),
// NOTE (diagnostic). Checker agreement is not release readiness.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const INCLINE = 'dumbbell-incline-bench-press', E_INCLINE = 2;
const argv = process.argv.slice(2);
const rel = f => path.relative(ROOT, path.resolve(f)) || '.';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const scrub = s => String(s).split(ROOT + path.sep).join('').split(ROOT).join('.').split(os.tmpdir()).join('<tmp>').split(os.homedir()).join('~');
const lines = [], results = [];
const log = s => { s = scrub(s); lines.push(s); console.log(s); };
function record(status, label, name, detail = '') {
  results.push({status, label, name: scrub(name), detail: scrub(detail)});
  log(status.padEnd(10) + ' [' + label + '] ' + name + (detail ? '  -- ' + detail : ''));
}
function test(label, name, fn) {
  try { const r = fn(); if (r && r.status) record(r.status, label, name, r.detail); else record('PASS', label, name, r || ''); }
  catch (e) { record('FAIL', label, name, String(e && e.message || e).slice(0, 1500)); }
}
const must = (ok, msg) => { if (!ok) throw Error(msg); };
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ---- 1. viewer rule from the live source ------------------------------------------------
// Expected shape (src/geom.js): if(group===1&&(e===1||e===2))V[v+14]=Math.max(e===1?.12:.52,Math.min(1,1-5*(V[v+1]+.25)));
function extractRule() {
  const src = read('src/geom.js'), all = src.split('\n');
  const re = /if\(group===1&&\(([^)]*)\)\)V\[v\+14\]=Math\.max\(([^,]+),Math\.min\(([\d.]+),([\d.]+)-([\d.]+)\*\(V\[v\+(\d)\]\+([\d.]+)\)\)\);/;
  const at = all.findIndex(l => re.test(l));
  must(at >= 0, 'viewer per-vertex chest rule not found in src/geom.js (rule changed; update this test)');
  const m = all[at].match(re);
  must(new RegExp('e===' + E_INCLINE + '\\b').test(m[1]), 'rule no longer applies to exercise index ' + E_INCLINE + ': ' + m[1]);
  const floorExpr = m[2].trim(), t = floorExpr.match(/^e===(\d)\?([\d.]+):([\d.]+)$/);
  const floor = t ? Number(+t[1] === E_INCLINE ? t[2] : t[3]) : Number(floorExpr);
  must(Number.isFinite(floor), 'cannot evaluate floor expression ' + floorExpr);
  const rule = {line: at + 1, text: all[at].trim(), floor, cap: +m[3], base: +m[4], slope: +m[5], axis: +m[6], offset: +m[7],
    sha256: sha(Buffer.from(src))};
  rule.weight = c => Math.max(rule.floor, Math.min(rule.cap, rule.base - rule.slope * (c + rule.offset)));
  return rule;
}

// ---- 2. own mesh parser ------------------------------------------------------------------
function parseMesh(file, names) {
  const raw = zlib.gunzipSync(Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64'));
  let p = 0;
  const hlen = raw.readUInt32LE(0); p = 4;
  const [nv, nt, , pieces] = JSON.parse(raw.subarray(p, p + hlen).toString('latin1')); p += hlen;
  p += 91 * 76 * 4; // poses
  const parts = [];
  for (const [k, [n, icount, idx, group, weight]] of pieces.entries()) {
    const pos = new Float64Array(n * 3);
    for (let j = 0; j < 3; j++) { let a = 0; for (let i = 0; i < n; i++) { a += raw.readInt16LE(p); p += 2; pos[i * 3 + j] = a / 14000; } }
    if (group === 1) p += n * 3 * 2;  // chest morph deltas
    p += n * 3;                       // normals i8
    p += n;                           // colour index u8
    p += n * 2;                       // uv.y i16
    p += icount * 2;                  // index deltas i16
    parts.push({name: names[k], n, idx, group, weight, pos});
  }
  const total = parts.reduce((s, x) => s + x.n, 0);
  return {file, nv, nt, parts, consumed: p, bytes: raw.length, complete: p === raw.length && total === nv, sha256: sha(fs.readFileSync(file))};
}
function chestVertices(mesh) {
  const chest = mesh.parts.filter(x => x.group === 1), head = mesh.parts.find(x => x.name === 'Head');
  must(chest.length, 'no chest-group parts in ' + rel(mesh.file));
  must(head, 'no Head part to orient the body axis');
  const ys = [];
  for (const c of chest) for (let i = 0; i < c.n; i++) ys.push(c.pos[i * 3 + 1]);
  let hy = 0; for (let i = 0; i < head.n; i++) hy += head.pos[i * 3 + 1]; hy /= head.n;
  const ymin = Math.min(...ys), ymax = Math.max(...ys), mid = (ymin + ymax) / 2;
  const headward = Math.sign(hy - mid) || -1, span = ymax - ymin;
  const cls = y => { const u = headward < 0 ? (ymax - y) / span : (y - ymin) / span; return u >= 2 / 3 ? 'upper' : u <= 1 / 3 ? 'lower' : 'middle'; };
  return {chest, ys, ymin, ymax, headward, cls};
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const st = a => 'n ' + a.length + ' min ' + Math.min(...a).toFixed(3) + ' max ' + Math.max(...a).toFixed(3) + ' mean ' + mean(a).toFixed(3);

// ---- 3. viewer oracle and procedural activation ------------------------------------------
function viewerOracle(names) {
  const {exercises} = require('./reference.cjs');
  const src = ['inflater', 'decode', 'geom', 'legs', 'back', 'equipment', 'kinematics'].map(m => read('src/' + m + '.js')).join('\n');
  return {exercises, api: vm.runInThisContext('(function(names,exercises){\n' + src + '\nreturn {unpack,assemble,makeMotion};})')(names, exercises)};
}

log('# DEF-INC-01 per-vertex viewer-rule check ' + new Date().toISOString() + ' node ' + process.version);
let rule;
test('LIVE-SOURCE', 'extract the viewer per-vertex chest rule from src/geom.js', () => {
  rule = extractRule();
  return 'line ' + rule.line + ' (src/geom.js sha256 ' + rule.sha256.slice(0, 12) + '): incline weight = clamp(' + rule.base + ' - ' + rule.slope + '*(V[v+' + rule.axis + '] + ' + rule.offset + '), ' + rule.floor + ', ' + rule.cap + ')';
});

const meshes = [['blender/exports/mobile/asset.b64', 'blender/exports/mobile/names.json'], ['blender/exports/full/asset.b64', 'blender/exports/full/names.json']];
for (const d of fs.existsSync(path.join(ROOT, 'blender/exports/bundle')) ? fs.readdirSync(path.join(ROOT, 'blender/exports/bundle')).sort() : []) {
  for (const sub of ['', 'mobile', 'full']) {
    const a = path.join('blender/exports/bundle', d, sub, 'asset.b64'), n = path.join('blender/exports/bundle', d, sub, 'names.json');
    if (fs.existsSync(path.join(ROOT, a)) && fs.existsSync(path.join(ROOT, n))) meshes.push([a, n]);
  }
}
let procAct = null;
if (rule) for (const [assetRel, namesRel] of meshes) {
  const names = JSON.parse(read(namesRel));
  let mesh, cv;
  test('LIVE', 'own mesh parse of ' + assetRel, () => {
    mesh = parseMesh(path.join(ROOT, assetRel), names);
    must(mesh.complete, 'parser consumed ' + mesh.consumed + ' of ' + mesh.bytes + ' bytes (layout changed; per-vertex data may have been added)');
    cv = chestVertices(mesh);
    return mesh.nv + ' vertices, chest parts ' + cv.chest.map(c => c.name + '(' + c.n + ')').join(',') + ', head-ward = ' + (cv.headward < 0 ? '-y' : '+y') + ', chest y ' + cv.ymin.toFixed(3) + '..' + cv.ymax.toFixed(3) + ' (sha256 ' + mesh.sha256.slice(0, 12) + ')';
  });
  if (!cv) continue;
  const w = [], cls = [];
  for (const c of cv.chest) for (let i = 0; i < c.n; i++) { w.push(rule.weight(c.pos[i * 3 + rule.axis])); cls.push(cv.cls(c.pos[i * 3 + 1])); }
  const up = w.filter((_, i) => cls[i] === 'upper'), low = w.filter((_, i) => cls[i] === 'lower');
  test('LIVE', 'own per-vertex rule on ' + assetRel + ': upper chest weighted above lower chest', () => {
    must(up.length && low.length, 'empty upper/lower class');
    must(mean(up) > mean(low), 'upper mean ' + mean(up).toFixed(3) + ' <= lower mean ' + mean(low).toFixed(3));
    return 'upper ' + st(up) + ' | lower ' + st(low) + ' | at floor ' + w.filter(x => x === rule.floor).length + ', at cap ' + w.filter(x => x === rule.cap).length + ' of ' + w.length;
  });
  test('LIVE', 'own per-vertex weights equal the live viewer assemble() output for every chest vertex: ' + assetRel, () => {
    const {api} = viewerOracle(names), model = api.unpack(fs.readFileSync(path.join(ROOT, assetRel), 'utf8').trim());
    const {V} = api.assemble(model, E_INCLINE);
    let worst = 0, k = 0, checked = 0;
    for (const part of model.parts) {
      if (part.group !== 1) continue;
      const own = cv.chest.find(c => c.name === part.name);
      must(own && own.n === part.count, 'part mismatch ' + part.name);
      for (let i = 0; i < part.count; i++, checked++) worst = Math.max(worst, Math.abs(V[(part.start + i) * 16 + 14] - w[k++]));
    }
    must(checked === w.length, 'checked ' + checked + ' of ' + w.length);
    must(worst < 1e-6, 'own computation differs from viewer by ' + worst);
    return checked + ' vertices, max delta ' + worst.toExponential(2);
  });
  // Per frame sample: brightness = chest activation(t) * weight (src/cpu.js act[m-1]*V[i+14]).
  test('VIEWER-PROCEDURAL', 'per frame (91 samples): upper chest brightness >= lower chest on ' + assetRel + ' with the current procedural incline activation', () => {
    const {api, exercises} = viewerOracle(names);
    const real = api.makeMotion(api.unpack(fs.readFileSync(path.join(ROOT, assetRel), 'utf8').trim()).poses);
    const n = Math.round(exercises[E_INCLINE].duration * 30) + 1, mu = mean(up), ml = mean(low);
    let worst = Infinity, at = 0; procAct = [];
    for (let f = 0; f < n; f++) {
      const a = real(E_INCLINE, f / 30).act[0]; procAct.push(a);
      const r = ml * a > 0 ? (mu * a) / (ml * a) : Infinity;
      if (mu * a < ml * a) throw Error('frame ' + f + ': upper ' + (mu * a).toFixed(3) + ' < lower ' + (ml * a).toFixed(3));
      if (r < worst) { worst = r; at = f; }
    }
    return n + ' frames, chest act ' + st(procAct) + '; upper/lower brightness ratio min ' + worst.toFixed(3) + ' at frame ' + at + ' (ratio is constant because one chest channel scales both)';
  });
  // Diagnostic for S4: the same rule evaluated on world-space y after the incline root transform.
  test('VIEWER-PROCEDURAL', 'diagnostic: rule on bone-local y vs on incline world y (' + assetRel + ')', () => {
    const {api} = viewerOracle(names), B = api.makeMotion(api.unpack(fs.readFileSync(path.join(ROOT, assetRel), 'utf8').trim()).poses)(E_INCLINE, 0).bones;
    let differ = 0, worst = 0, k = 0;
    for (const c of cv.chest) for (let i = 0; i < c.n; i++, k++) {
      const [x, y, z] = [0, 1, 2].map(j => c.pos[i * 3 + j]);
      const wy = B[1] * x + B[5] * y + B[9] * z + B[13];
      const d = Math.abs(rule.weight(wy) - w[k]); if (d > .01) differ++; worst = Math.max(worst, d);
    }
    return {status: 'NOTE', detail: differ + ' of ' + w.length + ' chest vertices change weight by > 0.01 (max ' + worst.toFixed(3) + ') if a checker evaluates the rule on incline world y instead of the viewer\'s bone-local V[v+1]'};
  });
}

// ---- 4. re-export with incline weighting -------------------------------------------------
function findBundles(dir, depth = 4) {
  if (!fs.existsSync(dir) || depth < 0) return [];
  return fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).flatMap(e => {
    const f = path.join(dir, e.name);
    return e.isDirectory() ? findBundles(f, depth - 1) : e.name === 'bundle.json' || e.name.endsWith('.clip.json') ? [f] : [];
  });
}
function weightKeys(o, at = '') {
  if (!o || typeof o !== 'object') return [];
  return Object.entries(o).flatMap(([k, v]) => (/weight/i.test(k) ? [at + k] : []).concat(Array.isArray(v) ? [] : weightKeys(v, at + k + '.')));
}
const bundles = findBundles(path.join(ROOT, 'blender/exports/bundle'));
const candidates = bundles.map(f => {
  const j = JSON.parse(fs.readFileSync(f, 'utf8')), clips = j.clips || [j];
  const inc = clips.find(c => c.id === INCLINE);
  return {f, j, inc, blender: inc && inc.source && inc.source.kind === 'blender', keys: weightKeys(j).filter(k => !/^mesh\.bindings/.test(k))};
});
const reexports = candidates.filter(c => c.blender);
if (!reexports.length) {
  record('PENDING', 'LIVE', 'exported incline per-vertex weighting vs viewer rule (per vertex, per frame)',
    'missing input: no bundle under blender/exports/bundle/ carries a ' + INCLINE + ' clip with source.kind "blender" (' + bundles.length + ' bundle/fragment files scanned: ' +
    bundles.map(rel).join(', ') + '); waiting on a new export');
} else for (const c of reexports) {
  const ch = c.inc.tracks && c.inc.tracks.activation && c.inc.tracks.activation.channels;
  if (!c.keys.length) record('UNVERIFIED', 'LIVE', 'exported incline per-vertex weighting in ' + rel(c.f),
    'incline Blender clip present (activation channels ' + (ch || []).join(',') + ') but the bundle declares no per-vertex weighting data; the contract needs a per-vertex weight field before this can be compared per vertex');
  else record('UNVERIFIED', 'LIVE', 'exported incline per-vertex weighting in ' + rel(c.f),
    'weight-related keys found: ' + c.keys.join(', ') + '; encoding not yet defined in blender/contract/bundle-v1.md, add a parser for it here before comparing');
}

// ---- summary + evidence ------------------------------------------------------------------
const count = s => results.filter(r => r.status === s).length;
const open = results.filter(r => r.status !== 'PASS');
if (open.length) { log('# Not passed:'); for (const r of open) log('#   ' + r.status + ' [' + r.label + '] ' + r.name + (r.detail ? ' -- ' + r.detail : '')); }
log('# ' + ['PASS', 'FAIL', 'SKIP', 'PENDING', 'UNVERIFIED', 'NOTE'].map(s => s + ' ' + count(s)).join(', '));
log('# Checker agreement is not release readiness. VIEWER-PROCEDURAL rows describe the current viewer, not a Blender export.');
if (!argv.includes('--no-log')) {
  const dir = path.join(ROOT, 'test-logs', 'def-inc-01-vertex-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  fs.mkdirSync(dir); // exclusive: throws EEXIST rather than reuse a folder
  fs.writeFileSync(path.join(dir, 'def-inc-01-vertex.log'), lines.join('\n') + '\n', {flag: 'wx'});
  fs.writeFileSync(path.join(dir, 'def-inc-01-vertex.json'), JSON.stringify({when: new Date().toISOString(), node: process.version, rule: rule && {...rule, weight: undefined}, results}, null, 1) + '\n', {flag: 'wx'});
  console.log('evidence: ' + rel(dir) + '/');
}
process.exitCode = count('FAIL') ? 1 : 0;
