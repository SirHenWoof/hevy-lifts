'use strict';
/*
 * sample exercise catalog and workout-entry helpers.
 *
 * Contract
 * - Exercise IDs are the existing ids in src/workout.json and never change.
 * - motionIndex 0..6 is fixed per exercise (catalog order) and never follows display order.
 * - parts[0..2] are muscle channel groups 1..3; group 0 is neutral.
 * - A workout ENTRY is one session row: {entryId, exerciseId|null, title, sets:[{setId,index,...}]}.
 *   entryId is unique per row, so duplicates of one exercise and reordering are safe.
 * - The sample's entryIds e1..e7 are STORED in src/workout.json, on exercises[] (read by the page) and on
 *   entries[] (read here). They are never derived; createCatalog throws if the two disagree.
 * - setId is entryId + '-s' + index and index is 1-based, here and in src/import/normalize.cjs.
 * - Sets carry reps/weightKg/durationSeconds/distanceMeters/rpe ONLY when the imported data supplies
 *   them as finite, non-negative numbers. Anything else is left out as missing. Nothing is ever invented.
 * - Units: seconds, meters, kilograms. Coordinates: +Y forward.
 *
 * Pure: no I/O apart from loading src/workout.json when used through require().
 * In a browser, call createCatalog(workoutJson) yourself.
 */

const UNAVAILABLE = 'Animation unavailable';

// Canonical muscle ids for the body map. `labels` are the channel strings used in parts[].
const MUSCLES = Object.freeze([
 {id: 'chest', label: 'Chest', side: 'front', labels: ['Chest', 'Upper chest']},
 {id: 'shoulders', label: 'Shoulders', side: 'front', labels: ['Delts', 'Front delts']},
 {id: 'biceps', label: 'Biceps', side: 'front', labels: ['Biceps']},
 {id: 'brachialis', label: 'Brachialis', side: 'front', labels: ['Brachialis']},
 {id: 'forearms', label: 'Forearms', side: 'front', labels: ['Forearms']},
 {id: 'core', label: 'Core', side: 'front', labels: ['Core']},
 {id: 'triceps', label: 'Triceps', side: 'back', labels: ['Triceps']},
 {id: 'lats', label: 'Lats', side: 'back', labels: ['Lats']},
 {id: 'upper-back', label: 'Upper back', side: 'back', labels: ['Upper back']}
].map(m => Object.freeze({...m, labels: Object.freeze(m.labels)})));

const NUMERIC_SET_FIELDS = ['reps', 'weightKg', 'durationSeconds', 'distanceMeters', 'rpe'];

const isSetValue = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const clone = x => JSON.parse(JSON.stringify(x));
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function createCatalog(workout) {
 if (!workout || !Array.isArray(workout.exercises)) throw new TypeError('workout.exercises missing');
 const exercises = workout.exercises;
 const index = new Map();
 const titles = new Map();
 // Catalog metadata lives in workout.catalog[id] so the build-inlined exercises array stays unchanged.
 const metaOf = e => (workout.catalog && workout.catalog[e.id]) || e;
 exercises.forEach((e, i) => {
  const meta = metaOf(e);
  const motionIndex = Number.isInteger(meta.motionIndex) ? meta.motionIndex : i;
  if (index.has(e.id)) throw new Error('Duplicate exercise id ' + e.id);
  index.set(e.id, {exercise: e, meta, motionIndex});
  for (const t of [e.id, e.title, e.title + ' ' + e.detail, e.title + ' (' + e.detail + ')', ...(e.aliases || [])]) {
   const k = norm(t);
   if (k && !titles.has(k)) titles.set(k, e.id);
  }
 });

 // Row IDs are stored on both arrays. entries[] may be reordered or hold duplicates, but an ID stored on an
 // exercise must name an entry of that exercise.
 if (Array.isArray(workout.entries)) for (const e of exercises) {
  if (e.entryId != null && !workout.entries.some(r => r.entryId === e.entryId && r.exerciseId === e.id))
   throw new Error('entryId ' + e.entryId + ' on ' + e.id + ' does not match workout.entries');
 }

 /** byId(exerciseId: string) -> catalog exercise object (read-only use) | null */
 function byId(exerciseId) {
  const hit = exerciseId == null ? null : index.get(String(exerciseId));
  return hit ? hit.exercise : null;
 }

 /** resolve(exerciseId) -> {motionIndex:number, animated:true} | {motionIndex:null, animated:false, label} */
 function resolve(exerciseId) {
  const hit = exerciseId == null ? null : index.get(String(exerciseId));
  return hit ? {motionIndex: hit.motionIndex, animated: true}
   : {motionIndex: null, animated: false, label: UNAVAILABLE};
 }

 /** idForTitle(title: string) -> exerciseId | null  (case/punctuation-insensitive, for the import adapter) */
 function idForTitle(title) {
  return titles.get(norm(title)) || null;
 }

 /** musclesOf(exerciseId) -> {category, primary:string[], assisting:string[]} | null */
 function musclesOf(exerciseId) {
  const hit = exerciseId == null ? null : index.get(String(exerciseId));
  if (!hit) return null;
  const m = hit.meta;
  return {category: m.category, equipment: [...(m.equipment || [])], primary: [...(m.primaryMuscles || [])], assisting: [...(m.assistingMuscles || [])]};
 }

 /** entriesFromSample() -> fresh deep copy of the 7 sample entries (16 sets, order 3,2,2,3,3,2,1) */
 function entriesFromSample() {
  if (Array.isArray(workout.entries)) return clone(workout.entries);
  // Without entries[], use the stored row IDs; makeEntry throws when one is missing.
  return exercises.map(e => makeEntry({exerciseId: e.id, title: displayTitle(e), sets: e.sets}, e.entryId));
 }

 /**
  * forList(entries = entriesFromSample()) -> {exercises, entries, clips} shaped for src/list.js rows():
  * exercises gain category and muscles {primary, assisting, stretching}; entries carry entryId, exerciseId,
  * title and a numeric set count (list.js reads entry.sets as a number).
  */
 function forList(entries) {
  const rows = entries || entriesFromSample();
  return {
   exercises: exercises.map(e => {
    const m = musclesOf(e.id), stretch = m.category === 'stretching';
    const def = clone(e);
    delete def.entryId; // a row ID belongs to the entry, not to the exercise definition
    return {...def, category: m.category, equipment: m.equipment, motionIndex: index.get(e.id).motionIndex,
     muscles: stretch ? {primary: [], assisting: [], stretching: [...m.primary, ...m.assisting]} : {primary: m.primary, assisting: m.assisting, stretching: []}};
   }),
   entries: rows.map(r => ({entryId: r.entryId, exerciseId: r.exerciseId, title: r.title, sets: r.sets.length})),
   clips: exercises.map(e => e.id)
  };
 }

 return {byId, resolve, idForTitle, musclesOf, entriesFromSample, forList, exercises, MUSCLES, UNAVAILABLE};
}

function displayTitle(e) {
 return ['Dumbbell', 'Machine'].includes(e.detail) ? e.title + ' (' + e.detail + ')' : e.title;
}

/**
 * makeEntry({exerciseId?, title, sets: number | Array<{reps?,weightKg?,durationSeconds?,distanceMeters?,rpe?}>}, entryId)
 * -> entry. Numeric set fields are copied only when finite and non-negative; others stay absent.
 */
function makeEntry(input, entryId) {
 if (!entryId) throw new TypeError('entryId required');
 const raw = typeof input.sets === 'number' ? Array.from({length: input.sets}, () => ({})) : (input.sets || []);
 const sets = raw.map((s, i) => {
  const set = {setId: entryId + '-s' + (i + 1), index: i + 1};
  for (const k of NUMERIC_SET_FIELDS) if (s && isSetValue(s[k])) set[k] = s[k];
  return set;
 });
 return {entryId: String(entryId), exerciseId: input.exerciseId == null ? null : String(input.exerciseId), title: String(input.title || ''), sets};
}

/** entryById(entries, entryId) -> entry | null. Always look up by entryId, never by array position. */
function entryById(entries, entryId) {
 return entries.find(e => e.entryId === entryId) || null;
}

/** reorder(entries, fromIndex, toIndex) -> new array; entries keep entryId and exerciseId. */
function reorder(entries, fromIndex, toIndex) {
 const out = entries.slice();
 if (fromIndex < 0 || fromIndex >= out.length || toIndex < 0 || toIndex >= out.length) throw new RangeError('index out of range');
 const [row] = out.splice(fromIndex, 1);
 out.splice(toIndex, 0, row);
 return out;
}

/** nextEntryId(entries) -> "e<N>" not used by any entry. */
function nextEntryId(entries) {
 const used = new Set(entries.map(e => e.entryId));
 let n = entries.length + 1;
 while (used.has('e' + n)) n++;
 return 'e' + n;
}

/** duplicateEntry(entries, entryId, newEntryId?) -> new array with a copy inserted after the source row. */
function duplicateEntry(entries, entryId, newEntryId) {
 const i = entries.findIndex(e => e.entryId === entryId);
 if (i < 0) throw new Error('Unknown entryId ' + entryId);
 const id = newEntryId || nextEntryId(entries);
 if (entries.some(e => e.entryId === id)) throw new Error('entryId already used ' + id);
 const copy = makeEntry({exerciseId: entries[i].exerciseId, title: entries[i].title, sets: entries[i].sets}, id);
 const out = entries.slice();
 out.splice(i + 1, 0, copy);
 return out;
}

/** validateEntries(entries) -> true, or throws on duplicate entryId/setId, bad set index or an invalid (e.g. negative) set value. */
function validateEntries(entries) {
 const ids = new Set(), setIds = new Set();
 for (const e of entries) {
  if (!e.entryId || ids.has(e.entryId)) throw new Error('Duplicate or missing entryId ' + e.entryId);
  ids.add(e.entryId);
  if (!Array.isArray(e.sets)) throw new Error('sets missing on ' + e.entryId);
  e.sets.forEach((s, i) => {
   if (!s.setId || setIds.has(s.setId)) throw new Error('Duplicate or missing setId ' + s.setId);
   if (s.index !== i + 1) throw new Error('Bad set index on ' + s.setId);
   for (const k of NUMERIC_SET_FIELDS) if (s[k] != null && !isSetValue(s[k])) throw new Error('Invalid ' + k + ' on ' + s.setId);
   setIds.add(s.setId);
  });
 }
 return true;
}

/**
 * filterByMuscle(catalog, entries, muscleId) -> {primary, assisting, stretching}
 * Each is [{entryId, exerciseId, title, setCount}] in entry order. Stretch-category entries never count as
 * primary or assisting work. Unknown exercises are skipped.
 */
function filterByMuscle(catalog, entries, muscleId) {
 const out = {primary: [], assisting: [], stretching: []};
 for (const entry of entries) {
  const m = catalog.musclesOf(entry.exerciseId);
  if (!m) continue;
  const row = {entryId: entry.entryId, exerciseId: entry.exerciseId, title: entry.title, setCount: entry.sets.length};
  const hit = m.primary.includes(muscleId) || m.assisting.includes(muscleId);
  if (m.category === 'stretching') { if (hit) out.stretching.push(row); }
  else if (m.primary.includes(muscleId)) out.primary.push(row);
  else if (m.assisting.includes(muscleId)) out.assisting.push(row);
 }
 return out;
}

const api = {createCatalog, makeEntry, entryById, reorder, duplicateEntry, nextEntryId, validateEntries, filterByMuscle, displayTitle, MUSCLES, UNAVAILABLE};

if (typeof module === 'object' && module.exports) {
 const sample = createCatalog(require('./workout.json'));
 module.exports = Object.assign({}, api, {
  byId: sample.byId, resolve: sample.resolve, idForTitle: sample.idForTitle, musclesOf: sample.musclesOf,
  entriesFromSample: sample.entriesFromSample, forList: sample.forList,
  filterByMuscle: (entries, muscleId, catalog = sample) => filterByMuscle(catalog, entries, muscleId)
 });
} else if (typeof globalThis === 'object') {
 globalThis.HevyCatalog = api;
}
