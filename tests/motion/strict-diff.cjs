'use strict';
// Sample- and channel-exact comparison of two hevy-clips/1 bundles.
// Unlike contract.cjs diffBundles() it lists every differing float, includes the root bone, and
// compares bit patterns: +0 and -0 count as different (size 0) unless a tolerance is given.
// It also compares everything that is not a float: clip lists, channels, timing, phases, mesh hashes.
const {isDeepStrictEqual} = require('node:util');
const C = require('./contract.cjs');
const TRACKS = ['bones', 'morph', 'activation', 'grips', 'equipment'];
const USAGE = '--diff <base> <mutated> --expect <clip-id> samples=<n|a-b,...> channels=<name,...> [tolerance=<number>]';

// One track in any supported encoding -> Map "track.channel" -> {data, stride}.
function channelsOf(name, raw, ctx) {
  const out = new Map();
  const add = (channel, data) => {
    const stride = data.length / ctx.n;
    if (!Number.isInteger(stride)) throw Error(name + '.' + channel + ': ' + data.length + ' values do not divide into ' + ctx.n + ' samples');
    if (out.has(name + '.' + channel)) throw Error(name + '.' + channel + ': duplicate channel');
    out.set(name + '.' + channel, {data, stride});
  };
  const split = (names, data) => {
    const width = data.length / ctx.n, stride = width / names.length;
    if (!Number.isInteger(width) || !Number.isInteger(stride)) throw Error(name + ': ' + data.length + ' values do not divide into ' + ctx.n + ' samples x ' + names.length + ' channels');
    names.forEach((channel, c) => {
      const d = [];
      for (let i = 0; i < ctx.n; i++) for (let k = 0; k < stride; k++) d.push(data[i * width + c * stride + k]);
      add(channel, d);
    });
  };
  if (raw == null) return out;
  if (Array.isArray(raw) && raw.length && raw.every(c => c && typeof c === 'object' && !Array.isArray(c))) {
    for (const c of raw) add(c.id ?? c.name, C.decode(c.data !== undefined ? c.data : c.values, ctx).data);
    return out;
  }
  if (!Array.isArray(raw) && !ArrayBuffer.isView(raw) && !Object.keys(raw).some(k => C.RESERVED.has(k))) {
    for (const [k, v] of Object.entries(raw)) add(k, C.decode(v, ctx).data);
    return out;
  }
  const d = C.decode(raw, ctx);
  if (d.channels) { if (d.channels.length) split(d.channels, d.data); return out; }
  const width = d.data.length / ctx.n;
  // As in contract.cjs: names listed on the clip or bundle, never a guess from the width.
  if (name === 'bones' && !Array.isArray(ctx.bones)) throw Error('bones: track has no bone names (channels)');
  split(name === 'bones' ? ctx.bones : name === 'morph' && width === 1 ? ['chest'] : ['*'], d.data);
  return out;
}

const asLoaded = x => x && x.json && 'kind' in x ? x : {json: x, bin: null, kind: x && x.schema === C.FRAGMENT ? 'fragment' : 'bundle'};
const clipsOf = x => new Map((x.kind === 'fragment' ? [x.json] : x.json.clips).map(c => [c.id, c]));
const without = (o, ...keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !keys.includes(k)));

// -> {floats:[{clip, key, sample, component, a, b, abs}], structure:[text], compared:[id], samples: Map}
// crossQuality ignores only the fields that are allowed to differ between mobile and full.
function strictDiff(a, b, {crossQuality = false} = {}) {
  const A = asLoaded(a), B = asLoaded(b), CA = clipsOf(A), CB = clipsOf(B);
  const floats = [], structure = [], compared = [], samples = new Map(), channels = new Map();
  if (A.kind !== B.kind) structure.push('one input is a ' + A.kind + ', the other a ' + B.kind);
  if (A.kind === 'bundle' && B.kind === 'bundle') {
    const skip = ['clips', 'clipsData', 'generator', ...(crossQuality ? ['quality', 'mesh'] : [])];
    const x = without(A.json, ...skip), y = without(B.json, ...skip);
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!isDeepStrictEqual(x[k], y[k])) structure.push('bundle field "' + k + '" differs');
    if ([...CA.keys()].join() !== [...CB.keys()].join()) structure.push('clip lists differ: ' + [...CA.keys()].join(',') + ' | ' + [...CB.keys()].join(','));
  }
  for (const [id, ca] of CA) {
    const cb = CB.get(id);
    if (!cb) continue;
    compared.push(id);
    const da = ca.duration ?? ca.seconds, db = cb.duration ?? cb.seconds, n = C.expectedSamples(da);
    samples.set(id, n);
    const x = without(ca, 'tracks', 'source'), y = without(cb, 'tracks', 'source');
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!isDeepStrictEqual(x[k], y[k])) structure.push(id + ' field "' + k + '" differs');
    if (n !== C.expectedSamples(db)) { structure.push(id + ' sample counts differ: ' + n + ' | ' + C.expectedSamples(db)); continue; }
    const names = new Set([...TRACKS, ...Object.keys(ca.tracks || {}), ...Object.keys(cb.tracks || {})]), all = [];
    for (const name of names) {
      const ta = channelsOf(name, (ca.tracks || {})[name], {n, bin: A.bin, bones: ca.bones ?? A.json.bones}), tb = channelsOf(name, (cb.tracks || {})[name], {n, bin: B.bin, bones: cb.bones ?? B.json.bones});
      if ([...ta.keys()].join() !== [...tb.keys()].join()) structure.push(id + ' ' + name + ' channels differ: ' + [...ta.keys()].join(',') + ' | ' + [...tb.keys()].join(','));
      for (const [key, p] of ta) {
        const q = tb.get(key);
        all.push(key);
        if (!q) continue;
        if (p.stride !== q.stride) { structure.push(id + ' ' + key + ' stride differs: ' + p.stride + ' | ' + q.stride); continue; }
        for (let i = 0; i < p.data.length; i++) if (!Object.is(p.data[i], q.data[i]))
          floats.push({clip: id, key, sample: Math.floor(i / p.stride), component: i % p.stride, a: p.data[i], b: q.data[i], abs: Math.abs(p.data[i] - q.data[i])});
      }
    }
    channels.set(id, all);
  }
  // Every differing float in clips.bin must belong to a decoded track; anything else would be unseen.
  if (A.bin && B.bin) {
    let raw = 0;
    if (A.bin.length !== B.bin.length) structure.push('clips.bin lengths differ: ' + A.bin.length + ' | ' + B.bin.length);
    else {
      for (let i = 0; i < A.bin.length; i++) if (!Object.is(A.bin[i], B.bin[i])) raw++;
      if (raw !== floats.length) structure.push('clips.bin has ' + raw + ' differing floats but the decoded tracks show ' + floats.length);
    }
  }
  return {floats, structure, compared, samples, channels};
}

// Tokens after --expect -> {clip, samples:Set, channels:[text], tolerance}. Throws on anything unclear.
function parseExpect(tokens) {
  const bad = m => Error(m + '; usage: ' + USAGE);
  if (!tokens || !tokens.length) throw bad('--expect is missing');
  const [clip, ...rest] = tokens, out = {clip, samples: null, channels: null, tolerance: 0};
  if (clip.includes('=')) throw bad('--expect must start with a clip id');
  const seen = new Set();
  for (const token of rest) {
    const at = token.indexOf('='), key = token.slice(0, at), value = token.slice(at + 1);
    if (at < 0 || !['samples', 'channels', 'tolerance'].includes(key)) throw bad('unknown --expect item "' + token + '"');
    if (seen.has(key)) throw bad('--expect ' + key + ' given twice');
    seen.add(key);
    if (key === 'samples') {
      out.samples = new Set();
      for (const part of value.split(',')) {
        const m = part.match(/^(\d+)(?:-(\d+))?$/);
        if (!m || (m[2] !== undefined && +m[2] < +m[1]) || +(m[2] ?? m[1]) > 1e5) throw bad('bad sample "' + part + '"');
        for (let i = +m[1]; i <= +(m[2] ?? m[1]); i++) out.samples.add(i);
      }
    } else if (key === 'channels') {
      out.channels = value.split(',');
      if (out.channels.some(c => !c)) throw bad('empty channel name');
    } else {
      out.tolerance = value.trim() === '' ? NaN : Number(value);
      if (!(out.tolerance >= 0 && Number.isFinite(out.tolerance))) throw bad('bad tolerance "' + value + '"');
    }
  }
  if (!out.samples) throw bad('--expect needs samples=');
  if (!out.channels) throw bad('--expect needs channels=');
  return out;
}

// Compare the diff with the expectation. The allowed set must also be used in full: a named sample
// or channel that did not change means the expectation does not describe the edit.
function judge(diff, expect) {
  const errors = [], {clip, samples, channels, tolerance} = expect;
  if (!diff.compared.includes(clip)) return {errors: [clip + ' is not present in both bundles'], inside: [], outside: diff.floats, tolerated: []};
  const known = diff.channels.get(clip) || [], allowed = new Set(), n = diff.samples.get(clip);
  for (const c of channels) {
    const hits = known.filter(k => k === c || k.slice(k.indexOf('.') + 1) === c);
    if (hits.length === 1) allowed.add(hits[0]);
    else errors.push(hits.length ? 'channel "' + c + '" is ambiguous, use one of ' + hits.join(', ') : 'channel "' + c + '" does not exist in ' + clip + ' (has ' + known.join(', ') + ')');
  }
  for (const s of samples) if (s >= n) errors.push('sample ' + s + ' does not exist in ' + clip + ' (0..' + (n - 1) + ')');
  const inside = [], outside = [], tolerated = [];
  for (const f of diff.floats) {
    if (tolerance > 0 && f.abs <= tolerance) tolerated.push(f);
    else if (f.clip === clip && samples.has(f.sample) && allowed.has(f.key)) inside.push(f);
    else outside.push(f);
  }
  if (outside.length) errors.push(outside.length + ' float(s) changed outside the expected set, max ' + maxAbs(outside));
  errors.push(...diff.structure);
  const deadChannels = [...allowed].filter(k => !inside.some(f => f.key === k)), deadSamples = [...samples].filter(s => s < n && !inside.some(f => f.sample === s));
  if (deadChannels.length) errors.push('expected channel(s) did not change: ' + deadChannels.join(', '));
  if (deadSamples.length) errors.push('expected sample(s) did not change: ' + deadSamples.join(', '));
  return {errors, inside, outside, tolerated};
}
const maxAbs = l => l.reduce((m, f) => Math.max(m, f.abs), 0).toExponential(2);
function describe(f) {
  const v = x => Object.is(x, -0) ? '-0' : String(x);
  return f.clip + ' ' + f.key + ' sample ' + f.sample + ' component ' + f.component + ': ' + v(f.a) + ' -> ' + v(f.b) +
    ' size ' + f.abs.toExponential(3) + (f.abs === 0 ? ' (sign of zero only)' : '');
}
// One line per clip and channel: how many floats, which samples, largest size.
function summarize(floats) {
  const groups = new Map();
  for (const f of floats) { const k = f.clip + ' ' + f.key; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
  return [...groups].map(([k, l]) => {
    const s = [...new Set(l.map(f => f.sample))].sort((p, q) => p - q);
    return k + ': ' + l.length + ' float(s), ' + s.length + ' sample(s) ' + s[0] + (s.length > 1 ? '..' + s[s.length - 1] : '') + ', max ' + maxAbs(l);
  });
}

module.exports = {USAGE, strictDiff, parseExpect, judge, describe, summarize, maxAbs};
