#!/usr/bin/env node
'use strict';
// viewer regression tests: body map, list filters, duplicates, unknown lifts, muscle isolation.
// Run: node tests/viewer-filters.cjs [index-full.html index.html] [--json=out.json]
// PENDING = dependency not landed (auto-enables when it lands). SKIP = environment unavailable.
// HEVY_STRICT_PENDING=1 makes PENDING fail. Exit code 1 on any FAIL.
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

// ===== viewer-filters: body map, list filters, duplicates, unknown lifts, isolation =====
const catalog = fixture('app-filter-catalog.json');
const dupes = fixture('app-duplicate-exercise.json');
const unknown = fixture('app-unknown-lift.json');

function buildWorkout(base, spec) {
  return spec.order.map((id, i) => {
    const src = base.find(e => e.id === id);
    assert.ok(src, 'fixture id not in page catalog: ' + id);
    const copy = JSON.parse(JSON.stringify(src));
    if (spec.setsOverride && spec.setsOverride[i] != null) copy.sets = spec.setsOverride[i];
    return copy;
  });
}
const docText = h => h.document.textContent;
// F13-F16 above/below copy page rows as shipped (they carry whatever entryIds src/workout.json has).
// The S cases run the same behavior with every entryId removed; the P case removes exactly one.
const SAME_COUNT = {order: catalog.order.slice().reverse()};
const DUP_ORDER = dupes.appended.order;
const S_CASES = [
  {name: 'stripped-appended', make: file => stripIds(readPage(file, base => buildWorkout(base, dupes.appended)))},
  {name: 'stripped-reordered', make: file => stripIds(readPage(file, base => buildWorkout(base, dupes.reordered)))},
  {name: 'stripped-same-count-reorder', make: file => stripIds(readPage(file, base => buildWorkout(base, SAME_COUNT)))},
  // Row 2 has no ID and row 7, the other incline row, holds "e3", the ID position 2 would be given.
  {name: 'partial-one-missing', make: file => partialIds(readPage(file, base => buildWorkout(base, dupes.appended)),
    DUP_ORDER.map((id, i) => i === 2 ? null : i === 7 ? 'e3' : 'e' + (i + 1)))}
];
const current = rows => rows.filter(r => r.getAttribute('aria-current') === 'true');
const openList = (h, state) => { if (!state.get().listOpen) state.set({listOpen: true}, 'test'); };

async function run(file) {
  const tag = path.basename(file);
  const page = readPage(file);
  const P = id => tag + ' ' + id;

  await check(P('F01'), 'catalog fixture matches the page: 7 entries, sample order, 16 sets', () => {
    assert.ok(page.baseExercises, 'inlined catalog not found');
    assert.deepEqual(page.baseExercises.map(e => e.id), catalog.order);
    assert.deepEqual(page.baseExercises.map(e => e.sets), catalog.sets);
    assert.equal(page.baseExercises.reduce((s, e) => s + e.sets, 0), catalog.totalSets);
  });

  await check(P('F02'), 'list shows 7 rows / 16 sets in order with set counts only', () => {
    const h = load(page);
    const state = hevy(h);
    openList(h, state); h.step();
    const rows = listRows(h);
    assert.equal(rows.length, 7);
    assert.deepEqual(rows.map(rowId), catalog.order);
    const sets = rows.map(r => Number((r.textContent.match(/(\d+)\s*sets?\b/) || [])[1]));
    assert.deepEqual(sets, catalog.sets);
    assert.ok(!REPS_OR_WEIGHT.test(docText(h)), 'reps or weights text found: ' + (docText(h).match(REPS_OR_WEIGHT) || [])[0]);
    assert.deepEqual(h.errors, []);
  });

  await check(P('F03'), 'list rows carry data-row-key (contract attribute name)', () => {
    const h = load(page);
    hevy(h);
    const rows = listRows(h);
    const missing = rows.filter(r => r.getAttribute('data-row-key') == null);
    assert.equal(missing.length, 0, missing.length + '/' + rows.length + ' rows lack data-row-key (rows use data-key="' +
      rowKey(rows[0]) + '"); rename the attribute');
  });

  for (const [region, want] of Object.entries(catalog.regions)) {
    await check(P('F04-' + region), region + ' filter via state: primary ' + want.primary.map(p => p.sets).join('+') +
      ' sets, assisting and stretching listed separately', () => {
      const h = load(page);
      const state = hevy(h);
      const log = record(state);
      openList(h, state);
      state.set({filter: {regionId: region, side: want.side}}, 'test'); h.step();
      assert.ok(log.some(e => e.evt === 'filter' && e.regionId === region), 'no filter event');
      const rows = listRows(h);
      const by = g => rows.filter(r => sectionOf(r) === g);
      const primary = by('primary');
      assert.deepEqual(primary.map(rowId), want.primary.map(p => p.id), 'primary rows');
      const sets = primary.map(r => Number((r.textContent.match(/(\d+)\s*sets?\b/) || [])[1]));
      assert.deepEqual(sets, want.primary.map(p => p.sets), 'primary set counts');
      assert.equal(sets.reduce((a, b) => a + b, 0), want.primarySets);
      for (const id of want.assistingMustInclude) assert.ok(by('assisting').map(rowId).includes(id), id + ' not under assisting');
      assert.deepEqual(by('stretching').map(rowId), want.stretching, 'stretching rows');
      for (const id of want.neverPrimary) assert.ok(!primary.map(rowId).includes(id), id + ' listed as primary');
      const groups = ['primary', 'assisting', 'stretching'].map(g => by(g).length ? g : null).filter(Boolean);
      assert.equal(new Set(rows.map(sectionOf)).size >= groups.length, true);
      assert.ok(!REPS_OR_WEIGHT.test(docText(h)), 'reps or weights text found');
      return 'primary=' + primary.map(rowKey).join(',') + ' assisting=' + by('assisting').map(rowKey).join(',') +
        ' stretching=' + by('stretching').map(rowKey).join(',');
    });
  }

  await check(P('F05'), 'tap chest on the body map (region button and SVG path) filters the list; tap again clears', () => {
    const h = load(page);
    const state = hevy(h);
    openList(h, state);
    const bm = bodymap(h);
    const chip = bm.querySelector('button[data-region="chest"]');
    assert.ok(chip, 'no chest region button in .bodymap');
    chip.fire('click'); h.step();
    assert.equal(state.get().filter.regionId, 'chest');
    assert.equal(chip.getAttribute('aria-pressed'), 'true');
    const prim = listRows(h).filter(r => sectionOf(r) === 'primary').map(rowId);
    assert.deepEqual(prim, catalog.regions.chest.primary.map(p => p.id));
    chip.fire('click'); h.step();
    assert.equal(state.get().filter.regionId, null, 'second tap should clear');
    const path = bm.querySelector('path[data-region="chest"]');
    assert.ok(path, 'no chest SVG path');
    path.fire('click'); h.step();
    assert.equal(state.get().filter.regionId, 'chest', 'SVG path tap');
    assert.equal(state.get().muscleGroup, 0, 'body map must not change in-clip isolation');
  });

  await check(P('F05b'), 'list closed at the start: tapping chest (button, then SVG path) opens it on the chest lifts; clearing leaves it as it is; the toggle still closes it', () => {
    for (const how of ['button', 'path']) {
      const h = load(page), state = hevy(h), bm = bodymap(h), hit = bm.querySelector(how + '[data-region="chest"]');
      assert.equal(state.get().listOpen, false, how + ': the list must start closed');
      hit.fire('click'); h.step();
      assert.equal(state.get().listOpen, true, how + ': tap did not open the list');
      const prim = listRows(h).filter(r => sectionOf(r) === 'primary').map(rowId);
      assert.deepEqual(prim, catalog.regions.chest.primary.map(p => p.id), how);
      hit.fire('click'); h.step();
      assert.deepEqual([state.get().filter.regionId, state.get().listOpen], [null, true], how + ': clearing changed the open list');
      hit.fire('click'); h.step();
      h.document.querySelector('.wltoggle').fire('click'); h.step();
      assert.deepEqual([state.get().filter.regionId, state.get().listOpen], ['chest', false], how + ': the list could not be closed');
      hit.fire('click'); h.step();
      assert.deepEqual([state.get().filter.regionId, state.get().listOpen], [null, false], how + ': clearing opened the closed list');
    }
  });

  await check(P('F20'), 'as built, every lift plays its Blender clip with no fallback', () => {
    const h = load(page), state = hevy(h), root = h.document.querySelector('#lift-replay'), seen = [];
    for (const id of catalog.order) {
      state.set({exerciseId: id}, 'test'); h.step();
      seen.push([id, root.dataset.motionSource, root.dataset.motionFallback]);
    }
    assert.equal(seen.length, 7);
    assert.deepEqual(seen, catalog.order.map(id => [id, 'clip', 'no']));
  });

  await check(P('F06'), 'back side: lats via body map flips side and lists seated row as primary', () => {
    const h = load(page);
    const state = hevy(h);
    openList(h, state);
    const bm = bodymap(h);
    const back = bm.querySelector('button[data-side="back"].bm-side') || bm.querySelector('[data-side="back"]');
    assert.ok(back, 'no back side toggle');
    back.fire('click'); h.step();
    assert.equal(state.get().filter.side, 'back');
    const lats = bm.querySelector('button[data-region="lats"]');
    assert.ok(lats && !lats.hidden, 'lats button not visible on back side');
    lats.fire('click'); h.step();
    const prim = listRows(h).filter(r => sectionOf(r) === 'primary').map(rowId);
    assert.deepEqual(prim, ['machine-seated-row']);
  });

  await check(P('F07'), 'clearing the filter restores the full 7-row list (list Clear button)', () => {
    const h = load(page);
    const state = hevy(h);
    openList(h, state);
    state.set({filter: {regionId: 'chest'}}, 'test'); h.step();
    const clear = h.document.querySelector('.wlist .wlclear') || h.document.querySelector('.wlist [data-action="clear"]');
    assert.ok(clear, 'no clear control in the list');
    clear.fire('click'); h.step();
    assert.equal(state.get().filter.regionId, null);
    const rows = listRows(h);
    assert.equal(rows.length, 7);
    assert.ok(rows.every(r => sectionOf(r) === null), 'rows still grouped after clear');
  });

  await check(P('F08'), 'tapping a filtered row selects that exercise in the player', () => {
    const h = load(page);
    const state = hevy(h);
    openList(h, state);
    state.set({filter: {regionId: 'chest'}}, 'test'); h.step();
    const row = listRows(h).find(r => rowId(r) === 'dumbbell-incline-bench-press');
    row.fire('click'); h.step();
    assert.equal(state.get().exerciseId, 'dumbbell-incline-bench-press');
    assert.equal(h.get('.rtitle').textContent, 'Incline Bench Press');
    assert.equal(state.get().filter.regionId, 'chest', 'selection should keep the filter');
    assert.equal(current(listRows(h)).map(rowId).join(), 'dumbbell-incline-bench-press');
  });

  await check(P('F09'), 'muscle isolation in playback: tap toggles, Show all clears, frame changes, filter untouched', () => {
    const h = load(page);
    const state = hevy(h);
    const log = record(state);
    h.click('.play'); h.step();
    const normal = h.snapshot();
    for (const j of [1, 2, 3]) {
      h.click('[data-part="' + j + '"]'); h.step();
      assert.equal(state.get().muscleGroup, j);
      assert.equal(h.get('[data-part="' + j + '"]').getAttribute('aria-pressed'), 'true');
      assert.ok(h.get('.rnotice').textContent.endsWith('isolated'), h.get('.rnotice').textContent);
      assert.ok(!h.snapshot().equals(normal), 'isolation ' + j + ' did not change the model');
    }
    h.click('[data-part="3"]'); h.step();
    assert.equal(state.get().muscleGroup, 0, 'tapping the isolated muscle again should clear');
    assert.ok(h.snapshot().equals(normal), 'clear should restore the frame');
    h.click('[data-part="1"]'); h.click('.rall'); h.step();
    assert.equal(state.get().muscleGroup, 0);
    assert.ok(h.get('.rall').hidden);
    assert.ok(log.filter(e => e.evt === 'muscle').length >= 5, 'muscle events');
    assert.equal(state.get().filter.regionId, null, 'isolation must not set the body-map filter');
    state.set({filter: {regionId: 'chest'}}, 'test'); h.step();
    assert.equal(state.get().muscleGroup, 0, 'filter must not isolate');
  });

  await check(P('F10'), 'canvas tap isolates the picked muscle; switching exercise resets isolation', () => {
    const h = load(page);
    const state = hevy(h);
    h.click('.play'); h.step();
    const stage = h.get('.vision');
    const at = (n, x, y) => stage.fire('pointer' + n, {pointerId: 1, button: 0, clientX: x * h.box.width, clientY: y * h.box.height});
    at('down', 0.55, 0.5); at('up', 0.55, 0.5); h.step();
    assert.equal(state.get().muscleGroup, 1, 'pick chest');
    h.click('.next'); h.step();
    assert.equal(state.get().muscleGroup, 0, 'switch should reset isolation');
  });

  await check(P('F11'), 'no reps or weights appear for any of the 7 exercises', () => {
    const h = load(page);
    for (let i = 0; i < 7; i++) {
      h.input('.choose', i, 'change'); h.step();
      const t = docText(h);
      assert.ok(!REPS_OR_WEIGHT.test(t), 'exercise ' + i + ': ' + (t.match(REPS_OR_WEIGHT) || [])[0]);
    }
  });

  await check(P('F12'), 'unknown id via state shows "Animation unavailable" in .rnotice without throwing or fake data', () => {
    const h = load(page);
    const state = hevy(h);
    const before = h.get('#rep-position').value;
    state.set({exerciseId: unknown.unknownIdNotInCatalog}, 'test');
    for (let i = 0; i < 5; i++) h.step(100);
    assert.equal(h.get('.rnotice').textContent, unknown.expectedNotice);
    assert.equal(state.get().unavailable, true);
    assert.equal(state.get().playing, false, 'unknown lift must not animate');
    assert.equal(h.get('#rep-position').value, before, 'scrubber moved on an unavailable lift');
    assert.ok(!REPS_OR_WEIGHT.test(docText(h)), 'reps/weights');
    assert.deepEqual(h.errors, []);
    state.set({exerciseId: 'machine-seated-row'}, 'test'); h.step();
    assert.equal(h.get('.rtitle').textContent, 'Seated Row', 'recover after unknown');
    assert.notEqual(h.get('.rnotice').textContent, unknown.expectedNotice);
  });

  await check(P('F13'), 'fixture app-unknown-lift.json: unknown row shows "Animation unavailable", arrows reach it, no throw', () => {
    const p = readPage(file, base => base.concat([unknown.unknown]));
    const h = load(p);
    const state = hevy(h);
    openList(h, state); h.step();
    const rows = listRows(h);
    assert.equal(rows.length, 8);
    const row = rows[7];
    assert.equal(rowId(row), unknown.unknown.id);
    assert.ok(row.textContent.includes(unknown.expectedNotice), 'row text: ' + row.textContent);
    assert.ok(row.textContent.includes('2 sets'), 'set count from fixture');
    row.fire('click'); h.step();
    state.set({exerciseId: catalog.order[6]}, 'test'); h.step();
    h.click('.next'); h.step(); h.step(100);
    assert.equal(state.get().exerciseId, unknown.unknown.id, 'next from the last known entry should reach the unknown one');
    assert.equal(h.get('.rnotice').textContent, unknown.expectedNotice);
    assert.equal(h.get('.rtitle').textContent, 'Cable Crossover');
    assert.ok(!REPS_OR_WEIGHT.test(docText(h)), 'reps/weights');
    h.click('.next'); h.step();
    assert.equal(state.get().exerciseId, catalog.order[0], 'next wraps to the first entry');
    assert.deepEqual(h.errors, []);
  });

  for (const [variant, spec] of Object.entries(dupes)) {
    if (variant === 'fixture') continue;
    await check(P('F14-' + variant), 'fixture duplicates (' + variant + '): distinct row keys, aria-current follows each tapped row', () => {
      const p = readPage(file, base => buildWorkout(base, spec));
      const h = load(p);
      const state = hevy(h);
      openList(h, state); h.step();
      const rows = listRows(h);
      assert.equal(rows.length, spec.order.length);
      const keys = rows.map(rowKey);
      assert.equal(new Set(keys).size, keys.length, 'duplicate row keys: ' + keys.join(','));
      for (const i of spec.duplicateIndices) {
        listRows(h)[i].fire('click'); h.step();
        const cur = current(listRows(h));
        assert.equal(cur.length, 1, 'exactly one aria-current row');
        assert.equal(rowKey(cur[0]), keys[i], 'aria-current after tapping row ' + i);
        assert.equal(state.get().exerciseId, spec.duplicateId);
      }
      assert.deepEqual(h.errors, []);
    });

    await check(P('F15-' + variant), 'fixture duplicates (' + variant + '): every entry plays its motion (no "Animation unavailable")', () => {
      const p = readPage(file, base => buildWorkout(base, spec));
      const h = load(p);
      const state = hevy(h);
      const bad = [];
      for (const id of new Set(spec.order)) {
        state.set({exerciseId: id}, 'test'); h.step();
        if (state.get().unavailable || h.get('.rnotice').textContent === 'Animation unavailable') bad.push(id);
      }
      assert.deepEqual(bad, [], 'unavailable after reordering: ' + bad.join(', '));
    });

    await check(P('F16-' + variant), 'fixture duplicates (' + variant + '): next arrow visits all ' + spec.order.length + ' entries in order', () => {
      const p = readPage(file, base => buildWorkout(base, spec));
      const h = load(p);
      const state = hevy(h);
      openList(h, state);
      state.set({exerciseId: spec.order[0]}, 'test'); h.step();
      const seen = [];
      for (let i = 0; i < spec.order.length; i++) {
        const cur = current(listRows(h));
        seen.push(cur.length === 1 ? rowKey(cur[0]) : '?' + cur.length);
        h.click('.next'); h.step();
      }
      const want = listRows(h).map(rowKey);
      assert.deepEqual(seen, want, 'arrow sequence ' + seen.join(' > '));
    });
  }

  for (const c of S_CASES) {
    const rowsIn = p => pageConst(p, 'exercises').value;
    const chestIds = catalog.regions.chest.primary.map(p => p.id);

    await check(P('S14-' + c.name), c.name + ': distinct row keys, every row plays, aria-current follows each tapped row', () => {
      const p = c.make(file), h = load(p), state = hevy(h), input = rowsIn(p);
      openList(h, state); h.step();
      const keys = listRows(h).map(rowKey);
      assert.deepEqual(listRows(h).map(rowId), input.map(e => e.id), 'row order');
      assert.ok(keys.every(k => k), 'row without a key');
      assert.equal(new Set(keys).size, keys.length, 'duplicate row keys: ' + keys.join(','));
      for (const i of input.keys()) {
        listRows(h)[i].fire('click'); h.step();
        assert.deepEqual(current(listRows(h)).map(rowKey), [keys[i]], 'aria-current after tapping row ' + i);
        assert.equal(state.get().exerciseId, input[i].id);
        assert.equal(state.get().unavailable, false, 'row ' + i + ' unavailable');
      }
      assert.deepEqual(h.errors, []);
      return 'input entryIds=' + JSON.stringify(inputIds(p).rows) + '; observed keys=' + keys.join(',');
    });

    await check(P('S17-' + c.name), c.name + ': chest filter lists each matching row with its own set count; tapping one keeps the filter', () => {
      const p = c.make(file), h = load(p), state = hevy(h), input = rowsIn(p);
      openList(h, state); h.step();
      const keys = listRows(h).map(rowKey);
      const want = [...input.keys()].filter(i => chestIds.includes(input[i].id));
      bodymap(h).querySelector('button[data-region="chest"]').fire('click'); h.step();
      const primary = () => listRows(h).filter(r => sectionOf(r) === 'primary');
      assert.deepEqual(primary().map(rowKey), want.map(i => keys[i]), 'primary rows');
      assert.deepEqual(primary().map(r => Number((r.textContent.match(/(\d+)\s*sets?\b/) || [])[1])), want.map(i => input[i].sets), 'set counts');
      for (const [k, i] of want.entries()) {
        primary()[k].fire('click'); h.step();
        assert.deepEqual(current(listRows(h)).map(rowKey), [keys[i]], 'aria-current after tapping filtered row ' + k);
        assert.equal(h.get('.counter').textContent, (i + 1) + ' of ' + keys.length, 'counter after filtered row ' + k);
        assert.equal(state.get().filter.regionId, 'chest', 'filter kept');
      }
      h.document.querySelector('.wlist .wlclear').fire('click'); h.step();
      assert.deepEqual(listRows(h).map(rowKey), keys, 'full list after clear');
      assert.deepEqual(current(listRows(h)).map(rowKey), [keys[want[want.length - 1]]], 'selection survives clear');
      assert.deepEqual(h.errors, []);
    });

    await check(P('S16-' + c.name), c.name + ': with the chest filter on, next and previous visit every row in order and wrap', () => {
      const h = load(c.make(file)), state = hevy(h);
      openList(h, state); h.step();
      const keys = listRows(h).map(rowKey), n = keys.length;
      listRows(h)[0].fire('click'); h.step();
      state.set({filter: {regionId: 'chest', side: 'front'}}, 'test'); h.step();
      for (const [button, delta] of [['.next', 1], ['.prev', -1]]) for (let k = 1; k <= n; k++) {
        h.click(button); h.step();
        const at = ((delta * k) % n + n) % n;
        assert.deepEqual(current(listRows(h)).map(rowKey), [keys[at]], button + ' #' + k);
        assert.equal(h.get('.counter').textContent, (at + 1) + ' of ' + n, button + ' #' + k + ' counter');
      }
    });
  }

  await check(P('S13'), 'stripped-ID unknown lift: "Animation unavailable" row, never a chest match, reached by next and previous', () => {
    const p = stripIds(readPage(file, base => base.concat([unknown.unknown])));
    const h = load(p), state = hevy(h);
    openList(h, state); h.step();
    const row = listRows(h)[7];
    assert.equal(rowId(row), unknown.unknown.id);
    assert.ok(row.textContent.includes(unknown.expectedNotice), 'row text: ' + row.textContent);
    for (const [from, button] of [[6, '.next'], [0, '.prev']]) {
      listRows(h)[from].fire('click'); h.step();
      h.click(button); h.step(); h.step(100);
      assert.equal(state.get().exerciseId, unknown.unknown.id, button + ' reaches the unknown row');
      assert.equal(h.get('.rnotice').textContent, unknown.expectedNotice);
      assert.equal(h.get('.rtitle').textContent, unknown.unknown.title);
    }
    state.set({filter: {regionId: 'chest', side: 'front'}}, 'test'); h.step();
    assert.equal(sectionOf(listRows(h).find(r => rowId(r) === unknown.unknown.id)), 'other', 'unknown lift grouped under a muscle');
    assert.deepEqual(h.errors, []);
  });
}

(async () => {
  for (const file of targets()) await run(file);
  finish('tests/viewer-filters.cjs');
})();
