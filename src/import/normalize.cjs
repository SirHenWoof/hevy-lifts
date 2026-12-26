'use strict';
// Pure, offline Hevy workout -> local entry model normalizer.
// No network, no filesystem access beyond requiring the bundled JSON tables.
//
// Input shape verified (D2b-import-verify) against the official Hevy OpenAPI spec snapshot
// (components.schemas.Workout / Exercise / Set, GET /v1/workouts 200 response):
//   page     = { page, page_count, workouts: Workout[] }          (GET /v1/workouts)
//   Workout  = { id, title, start_time, end_time, ..., exercises: Exercise[] }
//   Exercise = { index, title, exercise_template_id, superset_id|null, notes|null, sets: Set[] }
//   Set      = { index, type, weight_kg|null, reps|null, distance_meters|null,
//                duration_seconds|null, rpe|null, custom_metric|null }
// Weights are always kilograms (weight_kg); no unit conversion is done.
// Accepted payloads: a paged wrapper { page, page_count, workouts }, a bare array of
// workouts, or a single Workout. Use normalizePage() to also keep page metadata.
//
// Entries use the src/catalog.cjs entry shape: `title` is the Hevy title verbatim ('' plus a warning
// when absent), setId is entryId + '-s' + index and index is 1-based. Hevy's own 0-based positions are
// kept in sourceIndex. `label` is set only when there is no motion, as in catalog.resolve().
//
// Set output field names match src/catalog.cjs makeEntry / NUMERIC_SET_FIELDS:
//   reps, weightKg, durationSeconds, distanceMeters, rpe.
// custom_metric is deliberately dropped (not part of the local Entry model); a
// non-null value produces a warning so nothing is lost silently.
// Null, absent or invalid numeric fields stay ABSENT in the output (never 0, never invented).

const DEFAULT_MAPPING = require('./mapping.json');
const WORKOUT = require('../workout.json');

const UNAVAILABLE = 'Animation unavailable';

// Fallback resolver until src/catalog.cjs (task D1) lands. Same signature:
// resolve(exerciseId) -> { motionIndex, animated, label } or null when unknown.
function createLocalResolver(exercises) {
  const byId = new Map();
  (exercises || WORKOUT.exercises).forEach((ex, i) => {
    byId.set(ex.id, { motionIndex: i, animated: true, label: ex.title });
  });
  return function resolve(exerciseId) {
    return byId.has(exerciseId) ? { ...byId.get(exerciseId) } : null;
  };
}

function normalizeTitle(title) {
  if (typeof title !== 'string') return '';
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function buildMatcher(mapping) {
  const m = mapping || DEFAULT_MAPPING;
  const templateIds = new Map(Object.entries(m.templateIds || {}));
  const exactTitles = new Map(Object.entries(m.titles || {}));
  const normTitles = new Map();
  for (const [title, id] of exactTitles) normTitles.set(normalizeTitle(title), id);
  return function match(exercise) {
    const tid = exercise && exercise.exercise_template_id;
    if (typeof tid === 'string' && templateIds.has(tid)) {
      return { exerciseId: templateIds.get(tid), matchedBy: 'templateId' };
    }
    const title = exercise && exercise.title;
    if (typeof title === 'string' && exactTitles.has(title)) {
      return { exerciseId: exactTitles.get(title), matchedBy: 'title' };
    }
    const norm = normalizeTitle(title);
    if (norm && normTitles.has(norm)) {
      return { exerciseId: normTitles.get(norm), matchedBy: 'normalizedTitle' };
    }
    return { exerciseId: null, matchedBy: null };
  };
}

// Copy a numeric field only if the source holds a finite, non-negative number.
// Anything else (absent, null, string, NaN, negative) stays absent; non-null
// invalid values are reported as warnings, never coerced.
function copyNumber(src, srcKey, dst, dstKey, warnings, where) {
  if (!src || !Object.prototype.hasOwnProperty.call(src, srcKey)) return;
  const v = src[srcKey];
  if (v === null || v === undefined) return;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
    dst[dstKey] = v;
  } else {
    warnings.push(`${where}: ignored invalid ${srcKey}=${JSON.stringify(v)}`);
  }
}

function normalizeSet(set, i, entryId, warnings) {
  const out = { setId: `${entryId}-s${i + 1}`, index: i + 1 };
  if (set && Number.isInteger(set.index)) out.sourceIndex = set.index;
  if (set && typeof set.type === 'string') out.type = set.type;
  const where = out.setId;
  copyNumber(set, 'reps', out, 'reps', warnings, where);
  copyNumber(set, 'weight_kg', out, 'weightKg', warnings, where);
  copyNumber(set, 'duration_seconds', out, 'durationSeconds', warnings, where);
  copyNumber(set, 'distance_meters', out, 'distanceMeters', warnings, where);
  copyNumber(set, 'rpe', out, 'rpe', warnings, where);
  if (set && set.custom_metric !== null && set.custom_metric !== undefined) {
    warnings.push(`${where}: dropped custom_metric=${JSON.stringify(set.custom_metric)} (not in local Entry model)`);
  }
  return out;
}

function createNormalizer(options) {
  const opts = options || {};
  const resolve = typeof opts.resolve === 'function' ? opts.resolve : createLocalResolver();
  const match = buildMatcher(opts.mapping);

  function animationFor(exerciseId) {
    if (exerciseId === null) return { motionIndex: null, animated: false, label: UNAVAILABLE };
    const r = resolve(exerciseId);
    if (!r || r.animated === false || !Number.isInteger(r.motionIndex)) {
      return { motionIndex: null, animated: false, label: UNAVAILABLE };
    }
    return { motionIndex: r.motionIndex, animated: true };
  }

  function normalizeWorkout(workout, workoutPos) {
    const warnings = [];
    const w = workout && typeof workout === 'object' ? workout : {};
    const wid = typeof w.id === 'string' && w.id ? w.id : `workout${workoutPos || 0}`;
    const exercises = Array.isArray(w.exercises) ? w.exercises : [];
    if (!Array.isArray(w.exercises)) warnings.push(`${wid}: missing exercises array`);
    // Source array order is preserved verbatim (reordering and duplicates kept).
    const entries = exercises.map((ex, pos) => {
      const entryId = `${wid}:e${pos}`;
      const { exerciseId, matchedBy } = match(ex);
      const anim = animationFor(exerciseId);
      // A mapped ID the catalog does not know is treated as unknown for animation
      // but keeps its exerciseId only if the resolver confirmed it.
      const finalId = anim.animated ? exerciseId : null;
      const entry = {
        entryId,
        exerciseId: finalId,
        status: finalId ? 'matched' : 'unknown',
        matchedBy: finalId ? matchedBy : null,
        title: ex && typeof ex.title === 'string' ? ex.title : '',
        sourceTemplateId: ex && typeof ex.exercise_template_id === 'string' ? ex.exercise_template_id : null,
        motionIndex: anim.motionIndex,
        animated: anim.animated,
        sets: (ex && Array.isArray(ex.sets) ? ex.sets : []).map((s, i) => normalizeSet(s, i, entryId, warnings)),
      };
      if (anim.label) entry.label = anim.label;
      if (!entry.title) warnings.push(`${entryId}: missing title`);
      if (ex && Number.isInteger(ex.index)) entry.sourceIndex = ex.index;
      if (!ex || !Array.isArray(ex.sets)) warnings.push(`${entryId}: missing sets array`);
      return entry;
    });
    const out = { workoutId: wid, title: typeof w.title === 'string' ? w.title : null, entries, warnings };
    if (typeof w.start_time === 'string') out.startTime = w.start_time;
    return out;
  }

  function workoutList(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === 'object') {
      if (Array.isArray(payload.workouts)) return payload.workouts;
      if (Array.isArray(payload.exercises)) return [payload];
    }
    return [];
  }

  // Returns Workout[] normalized; page metadata is discarded (see normalizePage).
  function normalizePayload(payload) {
    return workoutList(payload).map((w, i) => normalizeWorkout(w, i));
  }

  // GET /v1/workouts page -> { page, pageCount, workouts }. page / pageCount are
  // copied only when the source holds integers; otherwise they are null (not guessed).
  function normalizePage(payload) {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    return {
      page: Number.isInteger(p.page) ? p.page : null,
      pageCount: Number.isInteger(p.page_count) ? p.page_count : null,
      workouts: normalizePayload(payload),
    };
  }

  return { normalizeWorkout, normalizePayload, normalizePage };
}

const defaultNormalizer = createNormalizer();

module.exports = {
  UNAVAILABLE,
  normalizeTitle,
  createLocalResolver,
  createNormalizer,
  normalizeWorkout: defaultNormalizer.normalizeWorkout,
  normalizePayload: defaultNormalizer.normalizePayload,
  normalizePage: defaultNormalizer.normalizePage,
};
