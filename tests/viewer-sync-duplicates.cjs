#!/usr/bin/env node
'use strict';
// list<->player sync on duplicate rows, as-shipped, stripped-ID, partial-ID and explicit-ID variants (independent tester).
// Run: node tests/viewer-sync-duplicates.cjs [index-full.html index.html] [--json=<new file>]
// Statuses: PASS, FAIL, PENDING, SKIP, UNVERIFIED (rowKey or hevyCatalog missing; never PASS).
// HEVY_STRICT_PENDING=1 makes PENDING and UNVERIFIED fail.
// ===== BEGIN COPIED HARNESS =====================================
// Copied from tests/viewer.cjs and extended. The same block appears in
// tests/viewer-mobile.cjs, tests/viewer-filters.cjs and tests/viewer-resume.cjs.
// Keep the three copies identical. The DOM, timing, layout and WebGL APIs are
// test doubles. The renderer, player, state, list and map code is the shipped
// bundle that runs unmodified, except where a check says it is a *fixture*:
// those checks swap the inlined `const exercises=` data before running.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const STRICT = process.env.HEVY_STRICT_PENDING === '1';
class Pending extends Error {}
class Skip extends Error {}
const pending = reason => { throw new Pending(reason); };
const skip = reason => { throw new Skip(reason); };

// ---- result registry -------------------------------------------------------
const results = [];
async function check(id, name, fn) {
  const row = {id, name, status: 'PASS', detail: ''};
  try {
    const note = await fn();
    if (typeof note === 'string') row.detail = note;
  } catch (err) {
    if (err instanceof Pending) { row.status = 'PENDING'; row.detail = 'PENDING: ' + err.message; }
    else if (err instanceof Skip) { row.status = 'SKIP'; row.detail = 'SKIP: ' + err.message; }
    else { row.status = 'FAIL'; row.detail = String(err && err.message || err).split('\n').slice(0, 6).join(' | '); }
  }
  results.push(row);
  console.log(row.status.padEnd(8) + row.id + '  ' + row.name + (row.detail ? '\n          ' + row.detail : ''));
  return row;
}
function finish(file) {
  const count = s => results.filter(r => r.status === s).length;
  console.log('\n' + file + ' summary: ' + ['PASS', 'PENDING', 'SKIP', 'FAIL'].map(s => s + '=' + count(s)).join(' '));
  const jsonArg = process.argv.find(a => a.startsWith('--json='));
  if (jsonArg) fs.writeFileSync(jsonArg.slice(7), JSON.stringify({file, results}, null, 1));
  if (STRICT && count('PENDING')) console.log('HEVY_STRICT_PENDING=1: PENDING checks count as failures');
  process.exitCode = count('FAIL') || (STRICT && count('PENDING')) ? 1 : 0;
}
function targets() {
  const files = process.argv.slice(2).filter(a => !a.startsWith('--'));
  return (files.length ? files : ['index-full.html', 'index.html']).map(f => path.resolve(ROOT, f));
}

// ---- page model ------------------------------------------------------------
function readPage(filename, exercisesOverride) {
  let html = fs.readFileSync(filename, 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1, 'Expected one embedded viewer script');
  let code = scripts[0][1];
  const marker = 'const exercises=';
  const at = code.indexOf(marker), end = at < 0 ? -1 : code.indexOf(';\n', at);
  const baseExercises = at < 0 ? null : JSON.parse(code.slice(at + marker.length, end));
  if (exercisesOverride) {
    if (at < 0) pending('fixture injection point `const exercises=` not found in ' + path.basename(filename) +
      ' (keep the inlined catalog or expose a test hook)');
    const list = typeof exercisesOverride === 'function' ? exercisesOverride(baseExercises) : exercisesOverride;
    code = code.slice(0, at) + marker + JSON.stringify(list).replaceAll('<', '\\u003c') + code.slice(end);
  }
  const markup = html.replace(scripts[0][0], '');
  const css = [...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n');
  return {filename, html, code, markup, css, baseExercises};
}

// Only plain tags, IDs, classes, [attr], [attr=v] and descendant selectors.
function compound(sel) {
  const parts = sel.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|^[\w-]+|\*/g) || [];
  return parts.map(token => {
    if (token === '*') return () => true;
    if (token[0] === '#') return el => el.attrs.id === token.slice(1);
    if (token[0] === '.') return el => (el.attrs.class || '').split(/\s+/).includes(token.slice(1));
    if (token[0] === '[') {
      const m = token.match(/^\[([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/);
      const value = m[2] ?? m[3] ?? m[4];
      return el => m[1] in el.attrs && (value === undefined || el.attrs[m[1]] === value);
    }
    return el => el.tag === token.toLowerCase();
  });
}
function selectorMatcher(selector) {
  const groups = selector.split(',').map(g => g.trim().replace(/\s*>\s*/g, ' ').split(/\s+/).map(compound));
  return (el, scope) => groups.some(chain => {
    if (!chain[chain.length - 1].every(t => t(el))) return false;
    let node = el.parentNode, i = chain.length - 2;
    while (i >= 0 && node && node !== scope) {
      if (node.attrs && chain[i].every(t => t(node))) i--;
      node = node.parentNode;
    }
    return i < 0;
  });
}

function load(page, opts = {}) {
  const {gpu = false, reduced = false, coarse = false, width = 320, height = Math.round(width * 0.7246),
    viewport = {w: width, h: 700}, dpr, intersection = false, glThrowAfter = Infinity} = opts;
  const box = {width, height};
  let now = 0, frames = [], timers = [], gpuDraws = 0, lostHandled = 0, rafRequests = 0;
  const errors = [];
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    getParameter: () => 4096, getExtension: () => null, isContextLost: () => false,
    drawElements() { if (++gpuDraws > glThrowAfter) throw Error('GPU draw failed (test double)'); }
  }, {get: (obj, key) => obj[key] || (() => ({}))});
  class Event {
    constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.detail = init.detail; this.defaultPrevented = false; }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.stopped = true; }
  }
  class CustomEvent extends Event {}
  function dispatch(node, e) {
    e.target = e.target || node;
    for (let n = node; n; n = e.bubbles ? n.parentNode : null) {
      e.currentTarget = n;
      for (const [fn, once] of [...(n._listeners.get(e.type) || new Map())]) {
        if (once) n._listeners.get(e.type).delete(fn);
        fn.call(n, e);
      }
      if (e.stopped) break;
    }
    return !e.defaultPrevented;
  }
  function node(tag, attrs = {}) {
    const el = {
      tag, attrs, children: [], parentNode: null, _text: '', _listeners: new Map(),
      nodeType: tag === '#text' ? 3 : 1, value: attrs.value || '', clientWidth: box.width, clientHeight: box.height,
      style: {setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; }},
      get ownerDocument() { return document; },
      get hidden() { return 'hidden' in attrs; },
      set hidden(v) { if (v) attrs.hidden = ''; else delete attrs.hidden; },
      get className() { return attrs.class || ''; }, set className(v) { attrs.class = String(v); },
      get id() { return attrs.id || ''; }, set id(v) { attrs.id = String(v); },
      get type() { return attrs.type || ''; }, set type(v) { attrs.type = String(v); },
      get disabled() { return 'disabled' in attrs; }, set disabled(v) { if (v) attrs.disabled = ''; else delete attrs.disabled; },
      get textContent() { return this._text + this.children.map(c => c.textContent).join(''); },
      set textContent(v) { this.children.forEach(c => { c.parentNode = null; }); this.children = []; this._text = String(v); },
      get innerHTML() { return this.textContent; },
      set innerHTML(v) { this.textContent = ''; parseInto(this, String(v)); },
      get firstChild() { return this.children[0] || null; },
      get lastChild() { return this.children[this.children.length - 1] || null; },
      get firstElementChild() { return this.children.find(c => c.nodeType === 1) || null; },
      get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; },
      get childNodes() { return this.children; },
      get nextElementSibling() { const s = this.parentNode ? this.parentNode.children : []; return s.slice(s.indexOf(this) + 1).find(c => c.nodeType === 1) || null; },
      get dataset() {
        return new Proxy({}, {
          get: (o, k) => attrs['data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase())],
          set: (o, k, v) => { attrs['data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase())] = String(v); return true; }
        });
      },
      classList: {
        _list: () => (attrs.class || '').split(/\s+/).filter(Boolean),
        add(...c) { attrs.class = [...new Set([...this._list(), ...c])].join(' '); },
        remove(...c) { attrs.class = this._list().filter(x => !c.includes(x)).join(' '); },
        contains(c) { return this._list().includes(c); },
        toggle(c, force) { const on = force ?? !this.contains(c); on ? this.add(c) : this.remove(c); return on; }
      },
      getBoundingClientRect: () => ({width: box.width, height: box.height, left: 0, top: 0, x: 0, y: 0, right: box.width, bottom: box.height}),
      getAttribute: key => attrs[key] ?? null,
      setAttribute(key, v) { attrs[key] = String(v); },
      setAttributeNS(ns, key, v) { attrs[key] = String(v); },
      removeAttribute(key) { delete attrs[key]; },
      hasAttribute: key => key in attrs,
      toggleAttribute(key, force) { const on = force ?? !(key in attrs); if (on) attrs[key] = ''; else delete attrs[key]; return on; },
      setPointerCapture() { throw Error('Pointer no longer active'); },
      hasPointerCapture: () => false, releasePointerCapture() {},
      focus() { document.activeElement = el; }, blur() {}, scrollIntoView() { el.scrolled = (el.scrolled || 0) + 1; },
      appendChild(child) {
        if (child.tag === '#fragment') { [...child.children].forEach(c => el.appendChild(c)); return child; }
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el; el.children.push(child); return child;
      },
      append(...xs) { xs.forEach(x => el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x)); },
      prepend(...xs) { xs.reverse().forEach(x => el.insertBefore(typeof x === 'string' ? document.createTextNode(x) : x, el.children[0] || null)); },
      insertBefore(child, ref) {
        if (!ref) return el.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el; el.children.splice(el.children.indexOf(ref), 0, child); return child;
      },
      removeChild(child) { const i = el.children.indexOf(child); if (i >= 0) el.children.splice(i, 1); child.parentNode = null; return child; },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
      replaceChildren(...xs) { el.textContent = ''; el.append(...xs); },
      replaceWith(x) { const p = el.parentNode; if (p) { p.insertBefore(x, el); p.removeChild(el); } },
      insertAdjacentHTML(where, markup) {
        const tmp = node('#fragment'); parseInto(tmp, markup);
        if (where === 'afterbegin') [...tmp.children].reverse().forEach(c => el.insertBefore(c, el.children[0] || null));
        else [...tmp.children].forEach(c => el.appendChild(c));
      },
      contains(other) { for (let n = other; n; n = n.parentNode) if (n === el) return true; return false; },
      matches(sel) { return selectorMatcher(sel)(el, null); },
      closest(sel) { const m = selectorMatcher(sel); for (let n = el; n && n.attrs; n = n.parentNode) if (m(n, null)) return n; return null; },
      querySelectorAll(sel) {
        const m = selectorMatcher(sel), out = [];
        const walk = n => n.children.forEach(c => { if (c.nodeType === 1) { if (m(c, el)) out.push(c); walk(c); } });
        walk(el); return out;
      },
      querySelector(q) { return el.querySelectorAll(q)[0] || null; },
      addEventListener(type, fn, o) {
        if (typeof fn !== 'function') return;
        if (!el._listeners.has(type)) el._listeners.set(type, new Map());
        el._listeners.get(type).set(fn, !!(o && o.once));
      },
      removeEventListener(type, fn) { const l = el._listeners.get(type); if (l) l.delete(fn); },
      dispatchEvent: e => dispatch(el, e),
      // User-like event: bubbles, returns true when the handler called preventDefault (as tests/viewer.cjs).
      fire(type, props = {}) { const e = Object.assign(new Event(type, {bubbles: true}), props); dispatch(el, e); return e.defaultPrevented; },
      click() { return el.fire('click'); }
    };
    if (tag === '#text') el._text = String(attrs.text || '');
    if (tag === 'canvas') {
      el.width = Number(attrs.width) || box.width;
      el.height = Number(attrs.height) || box.height;
      const software = {
        createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4), width: w, height: h}),
        putImageData(img) { el.rgba = img.data; el.rgbaW = img.width; },
        drawImage(buf) { el.rgba = buf.rgba; el.rgbaW = buf.rgbaW; }
      };
      el.getContext = type => type === '2d' ? software : gpu && type === 'webgl2' ? gl : null;
    }
    return el;
  }
  function parseInto(root, markup) {
    const stack = [root];
    for (const [token] of markup.matchAll(/<[^>]+>|[^<]+/g)) {
      if (token.startsWith('<!')) continue;
      if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      const parent = stack[stack.length - 1];
      if (token[0] !== '<') { if (token.trim()) parent._text += token.trim(); continue; }
      const tag = token.match(/^<([\w-]+)/)[1].toLowerCase();
      const attrs = {};
      for (const [, key, a, b] of token.matchAll(/\s([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)) attrs[key] = a ?? b ?? '';
      const child = node(tag, attrs);
      parent.appendChild(child);
      if (!token.endsWith('/>') && !/^(meta|link|input|br|img|hr|source|base|wbr)$/.test(tag)) stack.push(child);
    }
  }
  const document = node('document');
  document.readyState = 'complete';
  document.hidden = false;
  Object.defineProperty(document, 'visibilityState', {get: () => document.hidden ? 'hidden' : 'visible'});
  document.createElement = tag => node(String(tag).toLowerCase());
  document.createElementNS = (ns, tag) => node(String(tag));
  document.createTextNode = text => node('#text', {text});
  document.createDocumentFragment = () => node('#fragment');
  document.getElementById = id => document.querySelector('#' + id);
  parseInto(document, page.markup.replace(/<!--[\s\S]*?-->|<style\b[^>]*>[\s\S]*?<\/style>/gi, ''));
  Object.defineProperty(document, 'body', {get: () => document.querySelector('body') || document});
  Object.defineProperty(document, 'documentElement', {get: () => document.querySelector('html') || document});

  const quiet = Object.assign(Object.create(console), {
    error: (...a) => errors.push(a.map(x => x && x.stack || String(x)).join(' ')),
    warn: (...a) => errors.push('warn: ' + a.join(' '))
  });
  let observer = null;
  const media = q => {
    let on = false;
    if (/prefers-reduced-motion:\s*reduce/.test(q)) on = reduced;
    else if (/pointer:\s*coarse/.test(q)) on = coarse;
    else if (/pointer:\s*fine/.test(q)) on = !coarse;
    else if (/min-width:\s*(\d+)/.test(q)) on = viewport.w >= Number(q.match(/min-width:\s*(\d+)/)[1]);
    else if (/max-width:\s*(\d+)/.test(q)) on = viewport.w <= Number(q.match(/max-width:\s*(\d+)/)[1]);
    return {matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}};
  };
  const win = node('window');
  Object.assign(win, {document, console: quiet, performance: {now: () => now},
    requestAnimationFrame: fn => { rafRequests++; frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    setTimeout: (fn, ms = 0) => { timers.push({at: now + ms, fn}); return timers.length; },
    clearTimeout() {}, matchMedia: media, Event, CustomEvent,
    innerWidth: viewport.w, innerHeight: viewport.h});
  if (dpr) win.devicePixelRatio = dpr;
  if (intersection) win.IntersectionObserver = class { constructor(cb) { observer = cb; } observe() {} disconnect() {} };
  win.window = win;
  document.defaultView = win;
  new vm.Script('((Math) => {\n' + page.code + '\n})(Math);', {filename: page.filename}).runInNewContext(win);
  const root = document.getElementById('lift-replay');
  const get = q => {
    const el = document.querySelector(q);
    assert.ok(el, 'Missing ' + q);
    return el;
  };
  const step = (ms = 60) => {
    now += ms;
    const due = timers.filter(t => t.at <= now);
    timers = timers.filter(t => t.at > now);
    due.forEach(t => t.fn());
    const work = frames;
    frames = [];
    for (const fn of work) fn(now);
    assert.ok(frames.length <= 1, 'Duplicate animation loop');
  };
  const click = q => get(q).fire('click');
  const input = (q, value, event) => {
    get(q).value = String(value);
    get(q).fire(event);
  };
  const snapshot = () => {
    const data = get('.soft').rgba;
    assert.ok(data && data.length && data.length % 4 === 0, 'Missing software frame');
    assert.ok(data.some((v, i) => i % 4 === 0 && v > 100), 'Blank frame');
    return Buffer.from(data);
  };
  const h = {get, step, click, input, snapshot, document, win, root, box, errors, page,
    gpuDraws: () => gpuDraws, queued: () => frames.length, rafRequests: () => rafRequests,
    now: () => now, setIntersecting(v) { assert.ok(observer, 'IntersectionObserver not used'); observer([{isIntersecting: v}]); },
    resize(w, hgt) { box.width = w; box.height = hgt; win.fire('resize'); }};
  const loading = get('.loading');
  assert.ok(loading.hidden, 'Startup failed: ' + loading.textContent + ' ' + errors.join(' | '));
  return h;
}

// ---- contract helpers (root.__hevy) ----------------------------------------
function hevy(h) {
  const api = h.root && h.root.__hevy;
  if (!api || !api.state) pending('src/state.js not in this build: root.__hevy.state missing');
  const s = api.state;
  assert.equal(typeof s.get, 'function', 'state.get');
  assert.equal(typeof s.set, 'function', 'state.set');
  assert.equal(typeof s.on, 'function', 'state.on');
  return s;
}
function record(state, events = ['select-exercise', 'filter', 'muscle', 'playback']) {
  const log = [];
  events.forEach(evt => state.on(evt, d => log.push({evt, ...d})));
  return log;
}
const ROW_SELECTOR = '[data-row-key], [data-key]';
function listRows(h) {
  const wl = h.document.querySelector('.wlist');
  if (!wl) pending('.wlist mount node missing from the page');
  const rows = wl.querySelectorAll(ROW_SELECTOR);
  if (!rows.length) {
    const why = h.errors.find(e => /HevyList/.test(e));
    pending('src/list.js not mounted into .wlist' + (why ? ' (' + why.split('\n')[0] + ')' : '') + '');
  }
  return rows;
}
const rowKey = r => r.getAttribute('data-row-key') ?? r.getAttribute('data-key');
const rowId = r => r.getAttribute('data-id') ?? r.getAttribute('data-exercise-id');
function sectionOf(row) {
  for (let n = row; n && n.attrs; n = n.parentNode) {
    const tagged = n.getAttribute('data-section') || n.getAttribute('data-group');
    if (tagged) return tagged;
    const m = (n.attrs.class || '').match(/\bwl-(primary|assisting|stretching|other)\b/);
    if (m) return m[1];
  }
  return null;
}
function bodymap(h) {
  const bm = h.document.querySelector('.bodymap');
  if (!bm) pending('.bodymap mount node missing from the page');
  if (!bm.children.length) {
    const why = h.errors.find(e => /HevyMap/.test(e));
    pending('src/map.js not mounted into .bodymap' + (why ? ' (' + why.split('\n')[0] + ')' : '') + '');
  }
  return bm;
}
const REPS_OR_WEIGHT = /\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|lb|lbs|pounds?|reps?)\b|\breps?\s*[:×x]\s*\d/i;
const fixture = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name), 'utf8'));
// ===== END COPIED HARNESS =================================================

// ===== BEGIN COPIED ID GUARDS ====================================
// Same block in tests/viewer-filters.cjs, viewer-sync-duplicates.cjs, viewer-unknown-keys.cjs,
// viewer-filters-entryid.cjs and viewer-mobile.cjs; keep the copies identical. They read and rewrite
// p.code, the exact script load() runs, so a guard describes the page under test and not the fixture.
// src/workout.json carries entryIds: rows copied from the page are NOT rows without IDs. Use stripIds.
function pageConst(p, name) {
  const marker = 'const ' + name + '=', at = p.code.indexOf(marker);
  if (at < 0) return null;
  const from = at + marker.length, end = p.code.indexOf(';\n', from);
  return {from, end, value: JSON.parse(p.code.slice(from, end))};
}
function setPageConst(p, name, value) {
  const c = pageConst(p, name);
  assert.ok(c, 'page has no const ' + name);
  p.code = p.code.slice(0, c.from) + JSON.stringify(value).replaceAll('<', '\\u003c') + p.code.slice(c.end);
}
const heldId = e => Object.hasOwn(e, 'entryId') ? e.entryId : null;
function inputIds(p) {
  const rows = pageConst(p, 'exercises'), cat = pageConst(p, 'hevyCatalog');
  assert.ok(rows && rows.value.length, 'page has no exercises input');
  return {rows: rows.value.map(heldId), catalog: cat && cat.value ? cat.value.entries.map(heldId) : []};
}
function assertNoInputIds(p) {
  const ids = inputIds(p);
  assert.deepEqual(ids.rows.concat(ids.catalog).filter(id => id !== null), [], 'INPUT GUARD: a stripped-ID page still has entryIds');
}
function assertAllInputIds(p, want) {
  const ids = inputIds(p);
  assert.ok(want.length && want.every(id => typeof id === 'string' && id), 'INPUT GUARD: explicit-ID case without IDs');
  assert.deepEqual(ids.rows, want, 'INPUT GUARD: an explicit-ID page does not carry the injected entryIds');
  assert.deepEqual(ids.catalog, want, 'INPUT GUARD: hevyCatalog does not carry the injected entryIds');
}
function assertPartialInputIds(p, missing) {
  const rows = inputIds(p).rows;
  assert.deepEqual(rows.map((id, i) => id === null ? i : -1).filter(i => i >= 0), missing, 'INPUT GUARD: rows without an entryId');
  const held = rows.filter(id => id !== null);
  assert.ok(held.length && held.every(id => typeof id === 'string' && id) && new Set(held).size === held.length, 'INPUT GUARD: other rows need distinct entryIds');
}
// Removes entryId from every exercises row and every hevyCatalog entry, then proves it is gone.
function stripIds(p) {
  const drop = list => list.map(e => { const c = {...e}; delete c.entryId; return c; });
  setPageConst(p, 'exercises', drop(pageConst(p, 'exercises').value));
  const cat = pageConst(p, 'hevyCatalog');
  if (cat && cat.value) setPageConst(p, 'hevyCatalog', {...cat.value, entries: drop(cat.value.entries)});
  assertNoInputIds(p);
  return p;
}
// Strips the page, then gives rows the listed IDs; null leaves that row without one.
function partialIds(p, ids) {
  stripIds(p);
  const rows = pageConst(p, 'exercises').value;
  assert.equal(ids.length, rows.length, 'one id slot per row');
  setPageConst(p, 'exercises', rows.map((e, i) => ids[i] === null ? e : {...e, entryId: ids[i]}));
  assertPartialInputIds(p, ids.map((id, i) => id === null ? i : -1).filter(i => i >= 0));
  return p;
}
// ===== END COPIED ID GUARDS ===============================================

// ===== viewer-sync-duplicates: list <-> player synchronization on duplicate rows =====
// Variants per fixture case (ids end in -M, -S, -P, -X):
//   as-shipped  : (was labelled missing-ID; the copied rows carry src/workout.json's entryIds since D6)
//                 tests/fixtures/app-duplicate-exercise.json through the ORIGINAL path
//                 (readPage exercisesOverride only; hevyCatalog untouched).
//   stripped-ID : the same page with every entryId removed; the input is asserted to have none.
//   partial-ID  : one row without an entryId, the others with one; asserted too.
//   explicit-ID : tests/fixtures/app-duplicate-exercise-entryid.json through fixturePage
//                 (page exercises AND const hevyCatalog=, distinct entryIds).
// Entry ID rules: no key format is asserted; {rowKey} alone selects
// that row, an unknown rowKey or one of another id is ignored (src/state.js selection rules).
// Missing state.rowKey or row keys => UNVERIFIED, never PASS.
class Unverified extends Error {}
const unverified = reason => { throw new Unverified(reason); };
async function checkV(id, name, variant, fn) {
  const row = await check(id, '[' + variant + '] ' + name, async () => {
    try { return await fn(); }
    catch (err) { if (err instanceof Unverified) throw new Pending('UNVERIFIED ' + err.message); throw err; }
  });
  row.variant = variant;
  if (row.status === 'PENDING' && row.detail.startsWith('PENDING: UNVERIFIED ')) {
    row.status = 'UNVERIFIED';
    row.detail = 'UNVERIFIED: ' + row.detail.slice('PENDING: UNVERIFIED '.length);
    console.log('  -> re-labelled UNVERIFIED (never PASS without rowKey)');
  }
  return row;
}
const dupMissing = fixture('app-duplicate-exercise.json');
const dupExplicit = fixture('app-duplicate-exercise-entryid.json');
const countOf = s => Array.isArray(s) ? s.length : s;

// as-shipped: same construction as tests/viewer-filters.cjs buildWorkout (original path).
function copiedRowsPage(file, spec) {
  const list = base => spec.order.map((id, i) => {
    const src = base.find(e => e.id === id);
    assert.ok(src, 'fixture id not in page catalog: ' + id);
    const copy = JSON.parse(JSON.stringify(src));
    if (spec.setsOverride && spec.setsOverride[i] != null) copy.sets = spec.setsOverride[i];
    return copy;
  });
  const p = readPage(file, list);
  p.entries = spec.order.map(exerciseId => ({exerciseId}));
  p.path = 'exercises only';
  return p;
}
// explicit-ID: same construction as tests/viewer-filters-entryid.cjs fixturePage.
function explicitIdPage(file, entries) {
  const ids = entries.map(e => e.entryId);
  assert.equal(new Set(ids).size, ids.length, 'fixture entryIds must be distinct');
  const p = readPage(file, base => entries.map(e => {
    const src = base.find(x => x.id === e.exerciseId);
    const out = src ? JSON.parse(JSON.stringify(src)) : {id: e.exerciseId, title: e.title, detail: e.detail || '', sets: 0};
    out.sets = countOf(e.sets); out.entryId = e.entryId;
    return out;
  }));
  const marker = 'const hevyCatalog=', at = p.code.indexOf(marker);
  if (at < 0) unverified('build has no `const hevyCatalog=`; explicit-ID path cannot be exercised');
  const end = p.code.indexOf(';\n', at), raw = p.code.slice(at + marker.length, end).trim();
  if (raw === 'null') unverified('hevyCatalog is null in this build');
  const cat = Object.assign({}, JSON.parse(raw), {entries: entries.map(e => ({entryId: e.entryId, exerciseId: e.exerciseId, title: e.title, sets: countOf(e.sets)}))});
  p.code = p.code.slice(0, at) + marker + JSON.stringify(cat).replaceAll('<', '\\u003c') + p.code.slice(end);
  p.entries = entries.map(e => ({exerciseId: e.exerciseId}));
  p.path = 'exercises + hevyCatalog';
  assertAllInputIds(p, ids);
  return p;
}

// Opens the page with the list expanded and returns the live helpers. UNVERIFIED without row keys.
function open(page) {
  const h = load(page);
  const state = hevy(h);
  state.set({listOpen: true}, 'test'); h.step();
  const rows = listRows(h);
  if (rows.some(r => rowKey(r) == null)) unverified('rendered rows carry no row key attribute');
  if (!('rowKey' in state.get())) unverified('state.rowKey absent in this build');
  const keys = rows.map(rowKey);
  assert.equal(rows.length, page.entries.length, 'row count');
  assert.equal(new Set(keys).size, keys.length, 'row keys not distinct: ' + keys.join(','));
  return {h, state, keys};
}
// Which row the picker shows: numeric value = entry position, else a row key, else an exercise id
// (only unambiguous when that id has a single row).
function pickerRow(h, keys, entries) {
  const v = String(h.get('.choose').value);
  if (/^\d+$/.test(v)) return Number(v);
  if (keys.includes(v)) return keys.indexOf(v);
  const hits = entries.map((e, i) => e.exerciseId === v ? i : -1).filter(i => i >= 0);
  return hits.length === 1 ? hits[0] : (hits.length ? 'ambiguous(' + v + ')' : 'none(' + v + ')');
}
// The single synchronization assertion used after every action.
function expectRow(ctx, page, i, how) {
  const {h, state, keys} = ctx;
  const cur = listRows(h).filter(r => r.getAttribute('aria-current') === 'true');
  assert.equal(cur.length, 1, how + ': ' + cur.length + ' aria-current rows');
  assert.equal(rowKey(cur[0]), keys[i], how + ': aria-current row');
  assert.equal(state.get().rowKey, keys[i], how + ': state.rowKey');
  assert.equal(state.get().exerciseId, page.entries[i].exerciseId, how + ': state.exerciseId');
  assert.equal(h.get('.counter').textContent, (i + 1) + ' of ' + keys.length, how + ': counter');
  assert.equal(pickerRow(h, keys, page.entries), i, how + ': picker shows row');
}

const SUFFIX = {'as-shipped': 'M', 'stripped-ID': 'S', 'partial-ID': 'P', 'explicit-ID': 'X'};
const CASES = [];
for (const name of ['appended', 'reordered']) {
  CASES.push({variant: 'as-shipped', name, make: file => copiedRowsPage(file, dupMissing[name]), dup: dupMissing[name].duplicateIndices});
  CASES.push({variant: 'stripped-ID', name, make: file => stripIds(copiedRowsPage(file, dupMissing[name])), dup: dupMissing[name].duplicateIndices});
  CASES.push({variant: 'explicit-ID', name, make: file => explicitIdPage(file, dupExplicit.variants[name].entries), dup: dupExplicit.variants[name].duplicateIndices});
}
// Same row count as the built page, so a picker rebuilt only on a count change keeps stale labels.
// `dup` is just the two rows the suite probes; this order has no duplicates.
const SAME_COUNT = {order: dupMissing.appended.order.slice(0, 7).reverse()};
CASES.push({variant: 'stripped-ID', name: 'same-count-reorder', make: file => stripIds(copiedRowsPage(file, SAME_COUNT)), dup: [0, 4]});
// Row 2 has no ID while row 7, the other incline row, holds "e3", the ID position 2 would be given.
CASES.push({variant: 'partial-ID', name: 'one-missing', dup: dupMissing.appended.duplicateIndices,
  make: file => partialIds(copiedRowsPage(file, dupMissing.appended), dupMissing.appended.order.map((id, i) => i === 2 ? null : i === 7 ? 'e3' : 'e' + (i + 1)))});

async function suite(file) {
  const tag = path.basename(file);
  for (const c of CASES) {
    const P = id => tag + ' ' + id + '-' + c.name + '-' + SUFFIX[c.variant];

    await checkV(P('Y01'), c.name + ': tapping every row (each duplicate) syncs state.rowKey, aria-current, counter and picker', c.variant, () => {
      const page = c.make(file), ctx = open(page);
      for (const i of [...c.dup, ...page.entries.keys()]) { listRows(ctx.h)[i].fire('click'); ctx.h.step(); expectRow(ctx, page, i, 'tap row ' + i); }
      assert.deepEqual(ctx.h.errors, []);
      return 'path=' + page.path + '; input entryIds=' + JSON.stringify(inputIds(page).rows) + '; keys=' + ctx.keys.join(',');
    });

    await checkV(P('Y02'), c.name + ': next arrow steps every copy in order and wraps', c.variant, () => {
      const page = c.make(file), ctx = open(page), n = page.entries.length;
      listRows(ctx.h)[0].fire('click'); ctx.h.step(); expectRow(ctx, page, 0, 'start');
      for (let k = 1; k <= n; k++) { ctx.h.click('.next'); ctx.h.step(); expectRow(ctx, page, k % n, 'next #' + k); }
    });

    await checkV(P('Y03'), c.name + ': previous arrow steps every copy in reverse and wraps', c.variant, () => {
      const page = c.make(file), ctx = open(page), n = page.entries.length;
      listRows(ctx.h)[0].fire('click'); ctx.h.step();
      for (let k = 1; k <= n; k++) { ctx.h.click('.prev'); ctx.h.step(); expectRow(ctx, page, (n - k % n) % n, 'prev #' + k); }
    });

    await checkV(P('Y04'), c.name + ': picker change selects a row and list/state/picker agree; every row is reachable from the picker', c.variant, () => {
      const page = c.make(file), ctx = open(page);
      const values = ctx.h.get('.choose').querySelectorAll('option').map(o => o.getAttribute('value'));
      const reached = new Set();
      for (const v of values) {
        ctx.h.input('.choose', v, 'change'); ctx.h.step();
        const i = ctx.keys.indexOf(ctx.state.get().rowKey);
        assert.ok(i >= 0, 'picker value ' + v + ': state.rowKey ' + ctx.state.get().rowKey + ' is not a row');
        expectRow(ctx, page, i, 'picker ' + v);
        reached.add(i);
      }
      const missing = [...page.entries.keys()].filter(i => !reached.has(i));
      assert.deepEqual(missing, [], 'rows the picker cannot select (' + values.length + ' options for ' + page.entries.length + ' rows)');
    });

    await checkV(P('Y08'), c.name + ': each picker option names its row (title and set count), and choosing it, next or previous shows that title', c.variant, () => {
      const page = c.make(file), ctx = open(page), {h} = ctx, input = pageConst(page, 'exercises').value;
      const options = h.get('.choose').querySelectorAll('option');
      const problems = [];
      if (options.length !== input.length) problems.push(options.length + ' options for ' + input.length + ' rows');
      input.forEach((e, i) => {
        const text = options[i] ? options[i].textContent : '(no option)';
        if (!text.includes(e.title) || !new RegExp('(?<!\\d)' + e.sets + '\\s*×').test(text)) problems.push('option ' + i + ' reads "' + text + '" for row "' + e.title + '", ' + e.sets + ' sets');
      });
      assert.ok(!problems.length, problems.join('; '));
      const shows = (i, how) => { expectRow(ctx, page, i, how); assert.equal(h.get('.rtitle').textContent, input[i].title, how + ': title'); };
      options.forEach((o, i) => { h.input('.choose', o.getAttribute('value'), 'change'); h.step(); shows(i, 'picker option ' + i); });
      for (let i = input.length - 2; i >= 0; i--) { h.click('.prev'); h.step(); shows(i, 'previous to ' + i); }
      for (let i = 1; i < input.length; i++) { h.click('.next'); h.step(); shows(i, 'next to ' + i); }
    });

    await checkV(P('Y05'), c.name + ': player-to-list: state.set({rowKey}) on each duplicate moves aria-current to that row', c.variant, () => {
      const page = c.make(file), ctx = open(page);
      for (const i of c.dup) { ctx.state.set({rowKey: ctx.keys[i]}, 'test'); ctx.h.step(); expectRow(ctx, page, i, 'state.set rowKey ' + ctx.keys[i]); }
    });

    await checkV(P('Y06'), c.name + ': unknown rowKey and a rowKey of another exercise are ignored safely', c.variant, () => {
      const page = c.make(file), ctx = open(page), [a, b] = c.dup;
      ctx.state.set({rowKey: ctx.keys[b]}, 'test'); ctx.h.step();
      ctx.state.set({rowKey: 'app05-no-such-row'}, 'test'); ctx.h.step();
      expectRow(ctx, page, b, 'unknown rowKey');
      const other = page.entries.findIndex(e => e.exerciseId !== page.entries[a].exerciseId);
      ctx.state.set({exerciseId: page.entries[a].exerciseId, rowKey: ctx.keys[other]}, 'test'); ctx.h.step();
      const i = ctx.keys.indexOf(ctx.state.get().rowKey);
      assert.ok(i >= 0 && page.entries[i].exerciseId === page.entries[a].exerciseId, 'rowKey of another exercise was accepted: ' + ctx.state.get().rowKey);
      expectRow(ctx, page, i, 'foreign rowKey');
      assert.deepEqual(ctx.h.errors, []);
    });

    await checkV(P('Y07'), c.name + ': unknown exercise shows "Animation unavailable" and highlights no row; recovers on row tap', c.variant, () => {
      const page = c.make(file), ctx = open(page);
      listRows(ctx.h)[c.dup[1]].fire('click'); ctx.h.step();
      ctx.state.set({exerciseId: 'app05-unknown-exercise'}, 'test'); ctx.h.step(); ctx.h.step(100);
      assert.equal(ctx.h.get('.rnotice').textContent, 'Animation unavailable');
      assert.equal(ctx.state.get().unavailable, true);
      const cur = listRows(ctx.h).filter(r => r.getAttribute('aria-current') === 'true');
      assert.deepEqual(cur.map(rowKey), [], 'a known row stayed highlighted for an unknown exercise');
      assert.ok(!REPS_OR_WEIGHT.test(ctx.h.document.textContent), 'reps/weights text');
      listRows(ctx.h)[c.dup[0]].fire('click'); ctx.h.step();
      expectRow(ctx, page, c.dup[0], 'recover');
      assert.deepEqual(ctx.h.errors, []);
    });

    await checkV(P('Y07u'), c.name + ': state.rowKey while an unknown exercise is selected (no contract; observed only)', c.variant, () => {
      const page = c.make(file), ctx = open(page);
      listRows(ctx.h)[c.dup[1]].fire('click'); ctx.h.step();
      ctx.state.set({exerciseId: 'app05-unknown-exercise'}, 'test'); ctx.h.step();
      unverified('contract gap: no source states rowKey for an id with no row; observed state.rowKey=' + JSON.stringify(ctx.state.get().rowKey));
    });
  }
}

(async () => {
  for (const file of targets()) await suite(file);
  const n = s => results.filter(r => r.status === s).length;
  console.log('\nUNVERIFIED=' + n('UNVERIFIED') + ' (rowKey or hevyCatalog missing; never counted as PASS)');
  finish('tests/viewer-sync-duplicates.cjs');
  if (STRICT && n('UNVERIFIED')) process.exitCode = 1;
})();
