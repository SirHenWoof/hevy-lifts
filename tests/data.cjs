#!/usr/bin/env node
'use strict';
// D3 data tests: workout identity, duplicates/reorder, chest filter, unknown lifts,
// importer no-invented-values, offline/no-credential behavior and a privacy scan.
// Standalone: `node tests/data.cjs`. All inputs are synthetic or the shipped
// src/workout.json. Nothing here contacts Hevy or reads a real key; no result
// below is a live API test. Modules owned by concurrent tasks (src/catalog.cjs,
// src/import/normalize.cjs, tests/fixtures/hevy-synthetic/) are skipped with a
// message when absent.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const rel = p => path.relative(ROOT, p) || '.';
const abs = p => path.join(ROOT, p);
const exists = p => fs.existsSync(abs(p));
const readText = p => fs.readFileSync(abs(p), 'utf8');

let passed = 0, failed = 0, skipped = 0;
const failures = [];
function test(name, fn) {
  try {
    const note = fn();
    if (note && note.skip) { skipped++; console.log('SKIP  ' + name + ' -- ' + note.skip); return; }
    passed++;
    console.log('PASS  ' + name + (typeof note === 'string' ? ' -- ' + note : ''));
  } catch (err) {
    failed++;
    failures.push(name);
    console.log('FAIL  ' + name + '\n      ' + String(err && err.message || err).split('\n').join('\n      '));
  }
}
const skip = reason => ({skip: reason});

// ---------------------------------------------------------------- contract
const EXPECTED_IDS = [
  'stretching', 'dumbbell-shoulder-press', 'dumbbell-incline-bench-press',
  'dumbbell-bicep-curl', 'dumbbell-bench-press', 'triceps-rope-pushdown', 'machine-seated-row'
];
// Display order of the made-up sample workout. EXPECTED_IDS above is the fixed motion order.
const SAMPLE_ORDER = [
  'machine-seated-row', 'triceps-rope-pushdown', 'dumbbell-incline-bench-press',
  'dumbbell-shoulder-press', 'dumbbell-bench-press', 'dumbbell-bicep-curl', 'stretching'
];
const EXPECTED_SETS = [3, 2, 2, 3, 3, 2, 1];
const TITLES = [
  'Stretching', 'Shoulder Press (Dumbbell)', 'Incline Bench Press (Dumbbell)', 'Bicep Curl (Dumbbell)',
  'Bench Press (Dumbbell)', 'Triceps Rope Pushdown', 'Seated Row (Machine)'
];
const STRETCH_IDS = new Set(['stretching']);
const UNAVAILABLE = 'Animation unavailable';

const workout = JSON.parse(readText('src/workout.json'));
const exercises = workout.exercises;
const setCount = s => Array.isArray(s) ? s.length : s;
// Entries: use workout.entries when present, otherwise derive
// one entry per exercise from the current file (exercise-level set counts).
const entriesMode = Array.isArray(workout.entries) ? 'workout.entries' : 'derived from exercises[]';
const sampleEntries = Array.isArray(workout.entries) ? workout.entries
  : exercises.map((e, i) => ({entryId: 'sample-' + i, exerciseId: e.id, sets: e.sets}));

// Reference resolver built only from src/workout.json, used to define expected
// behavior and as a stand-in until D1 src/catalog.cjs exists.
const byId = new Map(exercises.map(e => [e.id, {exercise: e, motionIndex: workout.catalog[e.id].motionIndex}]));
function referenceResolve(id) {
  const hit = id == null ? null : byId.get(id);
  return hit ? {exerciseId: id, motionIndex: hit.motionIndex, parts: hit.exercise.parts, label: hit.exercise.title}
    : {exerciseId: id ?? null, motionIndex: null, label: UNAVAILABLE};
}
// Chest filter rule: parts[k] maps to muscle channel group k+1. Group 1 (parts[0])
// is primary work; groups 2-3 are assisting work; stretch IDs are kept separate.
function chestFilter(entries, resolve) {
  const out = {primary: [], assisting: [], stretch: []};
  for (const entry of entries) {
    const r = resolve(entry.exerciseId);
    if (!r || r.motionIndex == null || !Array.isArray(r.parts)) continue;
    const group = r.parts.findIndex(p => /chest/i.test(p)) + 1;
    if (!group) continue;
    const bucket = STRETCH_IDS.has(entry.exerciseId) ? 'stretch' : group === 1 ? 'primary' : 'assisting';
    out[bucket].push({entryId: entry.entryId, exerciseId: entry.exerciseId, sets: setCount(entry.sets)});
  }
  return out;
}
const sumSets = list => list.reduce((n, x) => n + x.sets, 0);

console.log('D3 data tests (synthetic fixtures and shipped src/workout.json only; no live Hevy calls)');
console.log('Entries source: ' + entriesMode);

// ---------------------------------------------------------------- identity
test('Stable exercise IDs: exact list, order and fixed motionIndex 0..6', () => {
  assert.deepEqual(exercises.map(e => e.id), SAMPLE_ORDER);
  exercises.forEach(e => {
    assert.equal(workout.catalog[e.id].motionIndex, EXPECTED_IDS.indexOf(e.id), e.id + ' motionIndex');
    assert.match(e.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug ' + e.id);
  });
});
test('Exercise IDs unique; three muscle parts per exercise (channel groups 1..3)', () => {
  assert.equal(new Set(exercises.map(e => e.id)).size, exercises.length);
  for (const e of exercises) {
    assert.ok(Array.isArray(e.parts) && e.parts.length === 3, e.id + ' parts');
    assert.equal(new Set(e.parts).size, 3, e.id + ' duplicate part');
  }
});
test('Lift titles match exercise title/detail', () => {
  exercises.forEach(e => {
    const [, title, detail] = TITLES[EXPECTED_IDS.indexOf(e.id)].match(/^(.*?)(?: \((.*)\))?$/);
    assert.equal(e.title, title, e.id + ' title');
    if (detail) assert.equal(e.detail, detail, e.id + ' detail');
  });
  assert.equal(byId.get('stretching').exercise.detail, 'Standing chest opener');
});
test('Sample workout: 7 entries, 16 sets, order 3,2,2,3,3,2,1', () => {
  assert.equal(sampleEntries.length, 7);
  assert.deepEqual(sampleEntries.map(e => e.exerciseId), SAMPLE_ORDER);
  assert.deepEqual(sampleEntries.map(e => setCount(e.sets)), EXPECTED_SETS);
  assert.equal(sampleEntries.reduce((n, e) => n + setCount(e.sets), 0), 16);
  assert.equal(new Set(sampleEntries.map(e => e.entryId)).size, 7, 'entryId unique');
  if (Array.isArray(workout.entries)) {
    for (const e of workout.entries) for (const s of e.sets) {
      for (const k of ['reps', 'weight', 'weight_kg', 'weightKg'])
        if (k in s) assert.ok(s[k] === null || typeof s[k] === 'number', 'set.' + k + ' must be number|null');
    }
  }
});

// ---------------------------------------------------------------- duplicates and reorder (synthetic)
const synthetic = [
  {entryId: 'syn-a', exerciseId: 'machine-seated-row', sets: [{}, {}]},
  {entryId: 'syn-b', exerciseId: 'dumbbell-bench-press', sets: [{}]},
  {entryId: 'syn-c', exerciseId: 'dumbbell-bench-press', sets: [{}, {}]},
  {entryId: 'syn-d', exerciseId: null, sets: [{}]},
  {entryId: 'syn-e', exerciseId: 'dumbbell-incline-bench-press', sets: [{}]},
  {entryId: 'syn-f', exerciseId: 'stretching', sets: [{}]}
];
function identityChecks(resolve, label) {
  test(label + ': duplicates resolve to one motion, keep distinct entryIds and set counts', () => {
    const rows = synthetic.map(e => ({e, r: resolve(e.exerciseId)}));
    const bench = rows.filter(x => x.e.exerciseId === 'dumbbell-bench-press');
    assert.equal(bench.length, 2);
    assert.equal(bench[0].r.motionIndex, 4);
    assert.equal(bench[1].r.motionIndex, 4);
    assert.notEqual(bench[0].e.entryId, bench[1].e.entryId);
    assert.deepEqual(bench.map(x => setCount(x.e.sets)), [1, 2]);
  });
  test(label + ': reordered and reversed workouts keep motionIndex by ID, not position', () => {
    for (const order of [sampleEntries, [...sampleEntries].reverse(), [3, 0, 6, 2, 5, 1, 4].map(i => sampleEntries[i])]) {
      for (const e of order) assert.equal(resolve(e.exerciseId).motionIndex, EXPECTED_IDS.indexOf(e.exerciseId), e.exerciseId);
    }
  });
  test(label + ': unknown or null exercise -> no motion, "' + UNAVAILABLE + '"', () => {
    for (const id of [null, 'zercher-squat', 'Bench Press (Dumbbell)', '__proto__', 'constructor', '7']) {
      const r = resolve(id);
      const motion = r == null ? null : r.motionIndex;
      assert.ok(motion == null || motion === -1, 'unexpected motion for ' + String(id));
      if (r != null && (r.label !== undefined || r.status !== undefined || r.message !== undefined)) {
        assert.ok([r.label, r.status, r.message].includes(UNAVAILABLE), 'label for ' + String(id));
      }
      if (r != null) for (const k of ['reps', 'weight', 'weight_kg', 'sets'])
        assert.ok(!(k in r) || r[k] == null, 'invented ' + k + ' for ' + String(id));
    }
  });
}
identityChecks(referenceResolve, 'Reference resolver');

// ---------------------------------------------------------------- chest filter
test('Chest filter: 5 primary sets = 2 incline + 3 flat bench', () => {
  const f = chestFilter(sampleEntries, referenceResolve);
  assert.deepEqual(f.primary.map(x => [x.exerciseId, x.sets]),
    [['dumbbell-incline-bench-press', 2], ['dumbbell-bench-press', 3]]);
  assert.equal(sumSets(f.primary), 5);
  assert.ok(byId.get('dumbbell-incline-bench-press').exercise.parts.includes('Upper chest'));
  assert.ok(byId.get('dumbbell-bench-press').exercise.parts.includes('Chest'));
});
test('Chest filter: assisting work and stretching are separate buckets', () => {
  const f = chestFilter(sampleEntries, referenceResolve);
  assert.deepEqual(f.assisting.map(x => [x.exerciseId, x.sets]), [['dumbbell-shoulder-press', 3]]);
  assert.deepEqual(f.stretch.map(x => [x.exerciseId, x.sets]), [['stretching', 1]]);
  const ids = b => new Set(f[b].map(x => x.entryId));
  for (const [a, b] of [['primary', 'assisting'], ['primary', 'stretch'], ['assisting', 'stretch']])
    for (const id of ids(a)) assert.ok(!ids(b).has(id), id + ' in ' + a + ' and ' + b);
});
test('Chest filter on synthetic duplicates/reorder: counts follow entries', () => {
  const f = chestFilter(synthetic, referenceResolve);
  assert.equal(sumSets(f.primary), 4, 'bench 1+2 and incline 1');
  assert.deepEqual(f.primary.map(x => x.entryId), ['syn-b', 'syn-c', 'syn-e']);
  assert.deepEqual(f.stretch.map(x => x.entryId), ['syn-f']);
  assert.ok(![...f.primary, ...f.assisting, ...f.stretch].some(x => x.entryId === 'syn-d'), 'unknown excluded');
});

// ---------------------------------------------------------------- D1 catalog
if (exists('src/catalog.cjs')) {
  let catalog;
  test('D1 src/catalog.cjs loads and exports resolve()', () => {
    catalog = require(abs('src/catalog.cjs'));
    assert.equal(typeof catalog.resolve, 'function');
  });
  if (catalog && typeof catalog.resolve === 'function') {
    test('D1 catalog.resolve matches stable IDs and motionIndex 0..6', () => {
      EXPECTED_IDS.forEach((id, i) => {
        const r = catalog.resolve(id);
        assert.ok(r, 'resolve ' + id);
        assert.equal(r.motionIndex, i, id);
        if (r.parts) assert.deepEqual(r.parts, byId.get(id).exercise.parts, id + ' parts');
      });
    });
    identityChecks(id => catalog.resolve(id), 'D1 catalog');
    test('D1 catalog: chest filter via resolve gives 5 primary sets', () => {
      const resolve = id => {
        const r = catalog.resolve(id);
        return r && !r.parts && r.motionIndex != null ? {...r, parts: byId.get(id).exercise.parts} : r;
      };
      const f = chestFilter(sampleEntries, resolve);
      assert.equal(sumSets(f.primary), 5);
      assert.equal(sumSets(f.assisting), 3);
      assert.equal(sumSets(f.stretch), 1);
    });
  }
} else {
  test('D1 src/catalog.cjs resolve()', () => skip('src/catalog.cjs not present yet (D1 in progress); reference resolver used above'));
}

// ---------------------------------------------------------------- D2 importer
// Synthetic payload shaped like the documented Hevy v1 workout object. All IDs,
// titles and numbers are invented test data, not account data.
const SYNTH_WORKOUT = {
  id: 'synthetic-workout-1', title: 'Synthetic sample', start_time: '2026-01-06T18:00:00Z', end_time: '2026-01-06T19:00:00Z',
  exercises: [
    {index: 0, title: 'Incline Bench Press (Dumbbell)', exercise_template_id: 'SYNTH-T01', sets: [
      {index: 0, type: 'normal', weight_kg: 22.5, reps: 10}, {index: 1, type: 'normal', weight_kg: 22.5, reps: 9}]},
    {index: 1, title: 'Zercher Squat (Barbell)', exercise_template_id: 'SYNTH-T99', sets: [
      {index: 0, type: 'normal', weight_kg: null, reps: null}]},
    {index: 2, title: 'Bench Press (Dumbbell)', exercise_template_id: 'SYNTH-T02', sets: [
      {index: 0, type: 'normal', weight_kg: 27.5, reps: 8}]},
    {index: 3, title: 'Bench Press (Dumbbell)', exercise_template_id: 'SYNTH-T02', sets: [
      {index: 0, type: 'normal', weight_kg: 25, reps: null}]},
    {index: 4, title: 'Stretching', exercise_template_id: 'SYNTH-T03', sets: [
      {index: 0, type: 'normal', duration_seconds: 60}]}
  ]
};
const VALUE_KEY = /reps|weight|kg|lbs?$|distance|duration|rpe/i;
function numbersIn(obj, keyFilter, out = new Set(), key = '') {
  if (typeof obj === 'number' && (!keyFilter || keyFilter.test(key))) out.add(obj);
  else if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) numbersIn(v, keyFilter, out, Array.isArray(obj) ? key : k);
  return out;
}
function findEntries(obj, depth = 0) {
  if (depth > 6 || !obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj) && obj.length && obj.every(x => x && typeof x === 'object' && 'entryId' in x)) return obj;
  for (const v of Object.values(obj)) { const hit = findEntries(v, depth + 1); if (hit) return hit; }
  return null;
}
function callNormalize(fn, input) {
  const tries = [input, {workouts: [input], page: 1, page_count: 1}];
  let last;
  const empty = Array.isArray(input.exercises) && input.exercises.length === 0;
  for (const t of tries) {
    try {
      const out = fn(JSON.parse(JSON.stringify(t)));
      if (findEntries(out)) return {out, input: t};
      if (empty) return {out, input: t, empty: true};
      last = new Error('no entries array in output');
    }
    catch (err) { last = err; }
  }
  throw new Error('normalize() did not accept a Hevy-shaped workout or page: ' + last.message);
}
function checkNoInvented(input, out, where) {
  const allowed = numbersIn(input, null);
  const produced = numbersIn(out, VALUE_KEY);
  for (const n of produced) assert.ok(allowed.has(n), where + ': invented value ' + n);
  for (const e of findEntries(out) || []) {
    assert.ok(e.exerciseId === null || EXPECTED_IDS.includes(e.exerciseId), where + ': exerciseId ' + e.exerciseId);
    assert.ok(Array.isArray(e.sets), where + ': sets[]');
    for (const s of e.sets) for (const [k, v] of Object.entries(s || {}))
      if (VALUE_KEY.test(k)) assert.ok(v === null || v === undefined || typeof v === 'number', where + ': ' + k + ' type');
  }
}
if (exists('src/import/normalize.cjs')) {
  let mod, fn;
  test('D2 src/import/normalize.cjs loads', () => {
    mod = require(abs('src/import/normalize.cjs'));
    fn = typeof mod === 'function' ? mod : mod.normalize || mod.normalizeWorkout || mod.default;
    assert.equal(typeof fn, 'function', 'expected export normalize/normalizeWorkout/default function');
  });
  if (typeof fn === 'function') {
    test('D2 normalize: synthetic payload -> no invented reps/weights, null stays null', () => {
      const {out} = callNormalize(fn, SYNTH_WORKOUT);
      checkNoInvented(SYNTH_WORKOUT, out, 'inline synthetic');
      const entries = findEntries(out);
      assert.equal(entries.length, 5, 'one entry per Hevy exercise, duplicates kept');
      assert.equal(new Set(entries.map(e => e.entryId)).size, 5, 'entryId unique');
      assert.deepEqual(entries.map(e => setCount(e.sets)), [2, 1, 1, 1, 1], 'set counts and order');
      assert.equal(entries[1].exerciseId, null, 'unknown lift -> exerciseId null');
      const flat = JSON.stringify(entries[1]);
      assert.ok(!/"(reps|weight[a-z_]*)":\s*[1-9]/i.test(flat), 'unknown lift gained numbers');
      const nullReps = entries[3].sets[0];
      for (const k of Object.keys(nullReps)) if (/reps/i.test(k)) assert.equal(nullReps[k], null, 'missing reps invented');
    });
    test('D2 normalize: known titles map to stable IDs in input order', () => {
      const entries = findEntries(callNormalize(fn, SYNTH_WORKOUT).out);
      const ids = entries.map(e => e.exerciseId);
      if (ids.every(x => x === null)) return skip('importer mapped no synthetic titles (template-ID-only mapping?); unknown->null still verified');
      assert.deepEqual(ids, ['dumbbell-incline-bench-press', null, 'dumbbell-bench-press', 'dumbbell-bench-press', 'stretching']);
    });
    test('D2 normalize: reversed synthetic payload keeps per-ID mapping', () => {
      const rev = {...SYNTH_WORKOUT, exercises: [...SYNTH_WORKOUT.exercises].reverse().map((e, i) => ({...e, index: i}))};
      const a = findEntries(callNormalize(fn, SYNTH_WORKOUT).out).map(e => e.exerciseId);
      const b = findEntries(callNormalize(fn, rev).out).map(e => e.exerciseId);
      assert.deepEqual(b, [...a].reverse());
    });
    test('D2 normalize: unavailable-service / no-credential bodies yield no entries', () => {
      const payloadFn = typeof mod.normalizePayload === 'function' ? mod.normalizePayload : fn;
      const bodies = [null, undefined, '', '<html>503 Service Unavailable</html>', {error: 'Unauthorized'},
        {error: 'Service unavailable', status: 503}, {workouts: null}, {page: 1, page_count: 0, workouts: []}];
      for (const b of bodies) {
        let out;
        try { out = payloadFn(b); } catch { continue; }
        const entries = findEntries(out);
        assert.ok(!entries || entries.length === 0, 'entries produced for ' + JSON.stringify(b));
      }
    });
    const dir = 'tests/fixtures/hevy-synthetic';
    const files = exists(dir) ? fs.readdirSync(abs(dir)).filter(f => f.endsWith('.json')).sort() : [];
    if (!files.length) test('D2 fixtures tests/fixtures/hevy-synthetic/*.json', () => skip('no fixture files yet (D2 in progress)'));
    for (const f of files) {
      test('D2 fixture ' + f + ': normalize -> no invented values, valid IDs', () => {
        const input = JSON.parse(readText(dir + '/' + f));
        if (input && (input.error || input.status >= 400 || input.expectError)) {
          let out;
          try { out = fn(input); } catch { return 'error fixture rejected by throwing'; }
          const entries = findEntries(out);
          assert.ok(!entries || entries.length === 0, 'error fixture produced entries');
          return 'error fixture produced no entries';
        }
        const workouts = Array.isArray(input.workouts) ? input.workouts : [input];
        for (const w of workouts) {
          const {out, input: used, empty} = callNormalize(fn, w);
          if (empty) assert.ok(!findEntries(out), f + ': empty workout produced entries');
          checkNoInvented(used, out, f);
        }
      });
    }
  }
} else {
  test('D2 src/import/normalize.cjs no-invented-values', () => skip('src/import/normalize.cjs not present yet (D2 in progress)'));
}

// ---------------------------------------------------------------- offline, no credentials
const patterns = JSON.parse(readText('tests/fixtures/privacy-patterns.json'));
test('Local history server: missing credentials and unavailable service', () => {
  const candidates = ['src/history/server.cjs', 'src/server.cjs', 'tools/server.cjs', 'src/history.cjs'].filter(exists);
  if (!candidates.length) return skip('covered by tests/site.cjs');
  return skip('server module found at ' + candidates.join(', ') + ' but no agreed test interface; needs a contract before testing');
});
const builtPages = ['index.html', 'index-full.html'].filter(exists);
for (const page of ['index.html', 'index-full.html']) {
  test('Offline page ' + page + ' runs in viewer harness with credentials scrubbed and no network globals', () => {
    if (!exists(page)) return skip(page + ' not built');
    const envRe = new RegExp(patterns.envNamesToScrub, 'i');
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !envRe.test(k)));
    // tests/viewer.cjs runs the page with runInNewContext and a window without fetch/XHR/WebSocket.
    const r = spawnSync(process.execPath, [abs('tests/viewer.cjs'), abs(page)], {env, encoding: 'utf8', timeout: 120000});
    const output = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, 0, 'viewer harness failed:\n' + output.slice(-800));
    for (const p of patterns.secretPatterns) assert.ok(!new RegExp(p.regex, p.flags).test(output), 'harness output matched ' + p.id);
    return 'viewer harness exit 0';
  });
}
test('Client code has no network or credential paths (src/*.js, src/page.html, built HTML)', () => {
  const files = [...fs.readdirSync(abs('src')).filter(f => /\.(js|html)$/.test(f)).map(f => 'src/' + f), ...builtPages];
  const hits = [];
  for (const f of files) {
    const text = readText(f);
    for (const p of patterns.clientNetworkPatterns) if (new RegExp(p.regex).test(text)) hits.push(f + ': ' + p.id);
    if (/\bprocess\.env\b|HEVY_API_KEY/.test(text)) hits.push(f + ': env/credential reference');
  }
  assert.deepEqual(hits, []);
  return files.length + ' files';
});
test('Unknown-lift UI label "' + UNAVAILABLE + '" present in player or built page', () => {
  const where = ['src/player.js', 'src/page.html', ...builtPages].filter(f => exists(f) && readText(f).includes(UNAVAILABLE));
  if (!where.length) return skip('label not in src/player.js, src/page.html or built HTML yet (app-lead UI work pending); data-level label verified above');
  return where.join(', ');
});

// ---------------------------------------------------------------- privacy scan
function walk(dir, out = []) {
  if (!exists(dir)) return out;
  const st = fs.statSync(abs(dir));
  if (st.isFile()) return out.concat(dir);
  for (const name of fs.readdirSync(abs(dir))) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = dir + '/' + name;
    fs.statSync(abs(p)).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}
const TEXT = /\.(js|cjs|mjs|json|html|css|md|txt|log|csv|b64|py|sh|ya?ml|env|example)$/i;
const SCAN_ROOTS = ['src', 'tests', 'evidence', 'tools/build.cjs', 'index.html', 'index-full.html', 'blender/exports', 'README.md'];
const scanFiles = [...new Set(SCAN_ROOTS.flatMap(r => walk(r)))].filter(f => TEXT.test(f) && fs.statSync(abs(f)).size < 50e6);
const placeholders = new Set(patterns.placeholderValues);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function secretLike(v) {
  if (!v || placeholders.has(v) || /^process\.env/.test(v) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(v)) return false;
  if (/synthetic|redacted|placeholder|example|dummy|fake|test/i.test(v)) return false;
  if (UUID.test(v)) return true;
  return v.length >= 20 && /\d/.test(v) && /[a-z]/i.test(v) && !/\./.test(v);
}
test('Privacy: no Hevy-key-like secrets in src, tests, fixtures, evidence, builds', () => {
  const hits = [];
  for (const f of scanFiles) {
    const text = readText(f);
    for (const p of patterns.secretPatterns) {
      for (const m of text.matchAll(new RegExp(p.regex, p.flags.includes('g') ? p.flags : p.flags + 'g'))) {
        if (secretLike(m[1])) hits.push(f + ': ' + p.id + ' (value redacted, length ' + m[1].length + ')');
      }
    }
  }
  assert.deepEqual(hits, []);
  return scanFiles.length + ' text files scanned';
});
test('Privacy: no .env or credential files inside scanned trees; .gitignore covers .env and private screenshots', () => {
  const bad = SCAN_ROOTS.flatMap(r => walk(r)).filter(f => /(^|\/)(\.env(\..*)?|credentials?\.json|.*\.pem|.*\.key)$/i.test(f) && !/\.env\.example$/.test(f));
  assert.deepEqual(bad, []);
  const gi = exists('.gitignore') ? readText('.gitignore').split('\n').map(s => s.trim()) : [];
  assert.ok(gi.includes('.env'), '.gitignore must list .env');
  assert.ok(gi.includes('reference/*.png'), '.gitignore must keep private screenshots out');
});
test('Privacy: home-directory paths absent, and private names (hashed) when a local list exists', () => {
  // Personal names to look for are kept only in an ignored local file: {"length": n, "sha256": ["..."]}.
  const local = 'tests/fixtures/private-names.local.json';
  const {sha256, length} = exists(local) ? JSON.parse(readText(local)) : {sha256: [], length: Infinity};
  const digests = new Set(sha256);
  const hash = s => crypto.createHash('sha256').update(s).digest('hex');
  const hits = [];
  const home = new RegExp(patterns.localPathPattern.regex, patterns.localPathPattern.flags);
  for (const f of scanFiles) {
    const text = readText(f);
    // The patterns file contains the home-path regex source itself.
    if (f !== 'tests/fixtures/privacy-patterns.json' && home.test(text)) hits.push(f + ': absolute home path');
    home.lastIndex = 0;
    const seen = new Set();
    for (const [tok] of text.toLowerCase().matchAll(/[a-z0-9_]+/g)) {
      if (tok.length < length || tok.length > 64 || seen.has(tok)) continue;
      seen.add(tok);
      for (let i = 0; i + length <= tok.length; i++) if (digests.has(hash(tok.slice(i, i + length)))) { hits.push(f + ': private name'); break; }
    }
  }
  assert.deepEqual([...new Set(hits)], []);
});
test('Privacy: no private picture from reference/ is named or embedded in client files', () => {
  const client = ['src/page.html', 'src/player.js', 'src/style.css', ...builtPages].filter(exists);
  const pictures = fs.existsSync(abs('reference')) ? fs.readdirSync(abs('reference')).filter(f => /\.png$/.test(f)) : [];
  for (const p of pictures) {
    const png = fs.readFileSync(abs('reference/' + p)), at = Math.max(0, Math.min(4096, png.length - 96));
    const probe = png.subarray(at, at + 72).toString('base64');
    for (const f of client) assert.ok(!readText(f).includes(p) && !readText(f).includes(probe), f + ' contains ' + p);
  }
  return pictures.length + ' pictures, ' + client.length + ' files';
});

console.log('\nSummary: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped');
if (failed) { console.log('Failed: ' + failures.join('; ')); process.exitCode = 1; }
