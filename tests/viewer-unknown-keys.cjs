#!/usr/bin/env node
'use strict';
// unknown-key cases (a) unknown exercise/clip, (b) unknown rowKey for a known exercise, (c) missing rowKey;
// as-shipped, stripped-ID, partial-ID and explicit-ID variants. Asserts only cited contracts.
// Run: node tests/viewer-unknown-keys.cjs [index-full.html index.html] [--json=<new file>]
// Statuses: PASS, FAIL, PENDING, SKIP, UNVERIFIED (rowKey/hevyCatalog missing; never PASS).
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

// ===== viewer-unknown-keys: cases (a) unknown exercise / unavailable clip, (b) unknown rowKey for a
// known exercise, (c) missing rowKey. Both variants. Assert only what a contract states (cited in each
// check name) plus the universal rule: aria-current only on the player's selected row (no desync).
// Anything else is recorded as "observed", never asserted. 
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
const countOf = s => Array.isArray(s) ? s.length : s;
const F = {
  dupM: fixture('app-duplicate-exercise.json').appended,
  dupX: fixture('app-duplicate-exercise-entryid.json').variants.appended,
  unkM: fixture('app-unknown-lift.json'),
  unkX: fixture('app-unknown-lift-entryid.json')
};
// as-shipped (was labelled missing-ID): original path, page `exercises` only (as tests/viewer-filters.cjs).
// The copied rows carry src/workout.json's entryIds since D6; stripped-ID removes them.
function copiedRowsPage(file, list) {
  const p = readPage(file, base => list(base));
  p.entries = list(p.baseExercises).map(e => ({exerciseId: e.id}));
  p.path = 'exercises only';
  return p;
}
// explicit-ID: page `exercises` + `const hevyCatalog=` with distinct entryIds (as viewer-filters-entryid.cjs).
function explicitIdPage(file, entries) {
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
  assertAllInputIds(p, entries.map(e => e.entryId));
  return p;
}
const dupBuild = base => F.dupM.order.map((id, i) => {
  const c = JSON.parse(JSON.stringify(base.find(e => e.id === id)));
  if (F.dupM.setsOverride[i] != null) c.sets = F.dupM.setsOverride[i];
  return c;
});
const withUnknown = base => base.concat([F.unkM.unknown]);
const SUFFIX = {'as-shipped': 'M', 'stripped-ID': 'S', 'partial-ID': 'P', 'explicit-ID': 'X'};
const VARIANTS = {
  'as-shipped': {dup: file => copiedRowsPage(file, dupBuild), unk: file => copiedRowsPage(file, withUnknown),
    unknownId: F.unkM.unknown.id, dupIdx: F.dupM.duplicateIndices},
  'stripped-ID': {dup: file => stripIds(copiedRowsPage(file, dupBuild)), unk: file => stripIds(copiedRowsPage(file, withUnknown)),
    unknownId: F.unkM.unknown.id, dupIdx: F.dupM.duplicateIndices},
  // dup: row 2 lacks an ID and row 7 holds "e3". unk: only the unknown row lacks one and row 0 holds its "e8".
  'partial-ID': {dup: file => partialIds(copiedRowsPage(file, dupBuild), F.dupM.order.map((id, i) => i === 2 ? null : i === 7 ? 'e3' : 'e' + (i + 1))),
    unk: file => partialIds(copiedRowsPage(file, withUnknown), ['e8', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', null]),
    unknownId: F.unkM.unknown.id, dupIdx: F.dupM.duplicateIndices},
  'explicit-ID': {dup: file => explicitIdPage(file, F.dupX.entries), unk: file => explicitIdPage(file, F.unkX.entries),
    unknownId: F.unkX.entries.find(e => e.unknown).exerciseId, dupIdx: F.dupX.duplicateIndices}
};

function open(page) {
  const h = load(page);
  const state = hevy(h);
  state.set({listOpen: true}, 'test'); h.step();
  const rows = listRows(h);
  if (rows.some(r => rowKey(r) == null)) unverified('rendered rows carry no row key attribute');
  if (!('rowKey' in state.get())) unverified('state.rowKey absent in this build');
  return {h, state, keys: rows.map(rowKey)};
}
const ZERO_SETS = /(?<!\d)0\s*(?:primary\s+)?(?:sets?\b|×)/;
const highlighted = h => listRows(h).filter(r => r.getAttribute('aria-current') === 'true');
// Universal rule: any highlighted row must be the player's selected row (state.exerciseId + state.rowKey).
function noWrongHighlight(ctx, how) {
  const cur = highlighted(ctx.h), s = ctx.state.get();
  assert.ok(cur.length <= 1, how + ': ' + cur.length + ' rows highlighted');
  if (cur.length) {
    assert.equal(rowId(cur[0]), s.exerciseId, how + ': highlighted row ' + rowKey(cur[0]) + ' is not the selected exercise ' + s.exerciseId);
    assert.equal(rowKey(cur[0]), s.rowKey, how + ': highlighted row ' + rowKey(cur[0]) + ' differs from state.rowKey ' + s.rowKey);
  }
  return 'highlight=' + (cur.length ? rowKey(cur[0]) : 'none') + ' state={exerciseId:' + s.exerciseId + ', rowKey:' + JSON.stringify(s.rowKey) + ', unavailable:' + s.unavailable + '}';
}
const select = (ctx, i) => { listRows(ctx.h)[i].fire('click'); ctx.h.step(); };

async function suite(file) {
  const tag = path.basename(file);
  for (const [variant, V] of Object.entries(VARIANTS)) {
    const P = id => tag + ' ' + id + '-' + SUFFIX[variant];

    await checkV(P('Ka1'), '(a) unknown/no-motion exercise in the workout: "Animation unavailable", paused, no wrong highlight ' +
      '[catalog.cjs:19,64-68; state.js:6-7,58; player.js:189-197; list.js:206-208]', variant, () => {
      const page = V.unk(file), ctx = open(page);
      const i = page.entries.findIndex(e => e.exerciseId === V.unknownId);
      select(ctx, 0);
      ctx.state.set({exerciseId: V.unknownId}, 'test'); ctx.h.step(); ctx.h.step(100);
      assert.equal(ctx.h.get('.rnotice').textContent, 'Animation unavailable', 'player notice');
      assert.equal(ctx.state.get().unavailable, true, 'state.unavailable');
      assert.equal(ctx.state.get().playing, false, 'paused');
      const rowText = listRows(ctx.h)[i].textContent;
      assert.ok(rowText.includes('Animation unavailable'), 'list row text: ' + rowText);
      assert.ok(!REPS_OR_WEIGHT.test(ctx.h.document.textContent), 'reps/weights text');
      assert.deepEqual(ctx.h.errors, []);
      return 'path=' + page.path + '; input entryIds=' + JSON.stringify(inputIds(page).rows) + '; observed ' + noWrongHighlight(ctx, 'unknown in workout');
    });

    await checkV(P('Ka1u'), '(a) state.rowKey for an unknown exercise that is a workout row (no contract; observed only)', variant, () => {
      const page = V.unk(file), ctx = open(page);
      ctx.state.set({exerciseId: V.unknownId}, 'test'); ctx.h.step();
      unverified('contract gap; observed state.rowKey=' + JSON.stringify(ctx.state.get().rowKey));
    });

    // state.rowKey is not asserted here (no contract, see Ka1u): only what the user sees must agree.
    // Tapping an unsupported row in the list is NOT covered: that check conflicts with
    // an earlier check and is still undecided.
    await checkV(P('Kd1'), '(d) unknown row chosen by picker, next and previous: list, picker, title, counter and notice agree', variant, () => {
      const page = V.unk(file), ctx = open(page), {h} = ctx, n = page.entries.length;
      const i = page.entries.findIndex(e => e.exerciseId === V.unknownId), title = pageConst(page, 'exercises').value[i].title;
      const problems = [];
      const see = how => {
        h.step(); h.step(100);
        const got = {list: listRows(h).map((r, k) => r.getAttribute('aria-current') === 'true' ? k : -1).filter(k => k >= 0).join(),
          picker: h.get('.choose').value, title: h.get('.rtitle').textContent, counter: h.get('.counter').textContent, notice: h.get('.rnotice').textContent};
        const want = {list: String(i), picker: String(i), title, counter: (i + 1) + ' of ' + n, notice: 'Animation unavailable'};
        for (const k of Object.keys(want)) if (got[k] !== want[k]) problems.push(how + ': ' + k + ' "' + got[k] + '", expected "' + want[k] + '"');
      };
      select(ctx, (i + n - 1) % n); h.click('.next'); see('next');
      select(ctx, (i + 1) % n); h.click('.prev'); see('previous');
      select(ctx, 0);
      const option = h.get('.choose').querySelectorAll('option')[i];
      if (option) { h.input('.choose', option.getAttribute('value'), 'change'); see('picker'); }
      else problems.push('picker: no option for row ' + i);
      assert.ok(!problems.length, problems.join('; '));
      assert.deepEqual(h.errors, []);
    });

    await checkV(P('Kd2'), '(d) a row whose set count is absent or null is not shown as zero sets (list, picker, player, chest filter)', variant, () => {
      const problems = [], seen = [];
      for (const [label, edit] of [['absent', e => { const c = {...e}; delete c.sets; return c; }], ['null', e => ({...e, sets: null})]]) {
        const page = V.unk(file), i = page.entries.findIndex(e => e.exerciseId === V.unknownId);
        for (const at of [i, 4]) {
          const p = {...page};
          setPageConst(p, 'exercises', pageConst(p, 'exercises').value.map((e, k) => k === at ? edit(e) : e));
          const ctx = open(p), {h} = ctx, how = label + ' count, ' + (at === i ? 'unknown' : 'known') + ' lift';
          const row = listRows(h)[at].querySelector('.wlsets');
          h.input('.choose', at, 'change'); h.step();
          const texts = {'list row': row ? row.textContent : '', 'picker option': (h.get('.choose').querySelectorAll('option')[at] || {textContent: ''}).textContent,
            'equipment line': h.get('.equipment').textContent};
          ctx.state.set({filter: {regionId: 'chest', side: 'front'}}, 'test'); h.step();
          texts['filtered list'] = h.get('.wlist').textContent;
          for (const [where, text] of Object.entries(texts)) if (ZERO_SETS.test(text)) problems.push(how + ': ' + where + ' reads "' + (where === 'filtered list' ? text.match(ZERO_SETS)[0] : text) + '"');
          seen.push(how + ' list="' + texts['list row'] + '"');
        }
      }
      assert.ok(!problems.length, problems.join('; ') + '. Observed: ' + seen.join('; '));
      return seen.join('; ');
    });

    await checkV(P('Ka2'), '(a) exercise id absent from the workout: "Animation unavailable", no wrong highlight ' +
      '[state.js:6-7,58; player.js:189-197]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      select(ctx, V.dupIdx[1]);
      ctx.state.set({exerciseId: 'app05-id-absent-from-workout'}, 'test'); ctx.h.step(); ctx.h.step(100);
      assert.equal(ctx.h.get('.rnotice').textContent, 'Animation unavailable');
      assert.equal(ctx.state.get().unavailable, true);
      assert.deepEqual(ctx.h.errors, []);
      return 'path=' + page.path + '; observed ' + noWrongHighlight(ctx, 'absent id');
    });

    await checkV(P('Ka2u'), '(a) state.rowKey for an exercise id absent from the workout (no contract; observed only)', variant, () => {
      const page = V.dup(file), ctx = open(page);
      ctx.state.set({exerciseId: 'app05-id-absent-from-workout'}, 'test'); ctx.h.step();
      unverified('contract gap; observed state.rowKey=' + JSON.stringify(ctx.state.get().rowKey));
    });

    await checkV(P('Kb1'), '(b) unknown rowKey alone is ignored: selection unchanged [state.js:46]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      select(ctx, V.dupIdx[1]);
      const before = ctx.state.get();
      ctx.state.set({rowKey: 'app05-no-such-row'}, 'test'); ctx.h.step();
      const after = ctx.state.get();
      assert.equal(after.exerciseId, before.exerciseId, 'exerciseId changed');
      assert.equal(after.rowKey, before.rowKey, 'rowKey changed');
      assert.notEqual(ctx.h.get('.rnotice').textContent, 'Animation unavailable', 'known selection became unavailable');
      return 'observed ' + noWrongHighlight(ctx, 'unknown rowKey alone');
    });

    await checkV(P('Kb2'), '(b) known exerciseId + unknown rowKey selects that id\'s first row ' +
      '[state.js:21,46; player.js:62-66; list.js:193-194]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      const id = page.entries[V.dupIdx[0]].exerciseId;
      select(ctx, 0);
      ctx.state.set({exerciseId: id, rowKey: 'app05-no-such-row'}, 'test'); ctx.h.step();
      assert.equal(ctx.state.get().exerciseId, id);
      assert.equal(ctx.state.get().rowKey, ctx.keys[V.dupIdx[0]], 'expected first row of ' + id);
      assert.equal(ctx.state.get().unavailable, false);
      return 'observed ' + noWrongHighlight(ctx, 'known id + unknown rowKey');
    });

    await checkV(P('Kb3'), '(b) known exerciseId + rowKey of another exercise: that key is ignored, first row of the id ' +
      '[state.js:46,51; player.js:62-66]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      const id = page.entries[V.dupIdx[0]].exerciseId, other = page.entries.findIndex(e => e.exerciseId !== id);
      ctx.state.set({exerciseId: id, rowKey: ctx.keys[other]}, 'test'); ctx.h.step();
      assert.equal(ctx.state.get().exerciseId, id);
      assert.equal(ctx.state.get().rowKey, ctx.keys[V.dupIdx[0]]);
      return 'observed ' + noWrongHighlight(ctx, 'foreign rowKey');
    });

    await checkV(P('Kc1'), '(c) exerciseId without rowKey selects the first row of that id, even from its second copy [state.js:45]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      const id = page.entries[V.dupIdx[0]].exerciseId;
      select(ctx, V.dupIdx[1]);
      assert.equal(ctx.state.get().rowKey, ctx.keys[V.dupIdx[1]], 'precondition: second copy selected');
      ctx.state.set({exerciseId: id}, 'test'); ctx.h.step();
      const s = ctx.state.get();
      // Same id: state.js:49-53 recomputes rowKey with no hint -> first row; if nothing changed it emits nothing.
      assert.equal(s.exerciseId, id);
      assert.equal(s.rowKey, ctx.keys[V.dupIdx[0]], 'expected first row of ' + id + ' (state.js:45)');
      return 'observed ' + noWrongHighlight(ctx, 'missing rowKey');
    });

    await checkV(P('Kc2'), '(c) exerciseId without rowKey from another exercise selects the first row [state.js:45]', variant, () => {
      const page = V.dup(file), ctx = open(page);
      const id = page.entries[V.dupIdx[0]].exerciseId;
      select(ctx, 0);
      ctx.state.set({exerciseId: id}, 'test'); ctx.h.step();
      assert.equal(ctx.state.get().rowKey, ctx.keys[V.dupIdx[0]]);
      return 'observed ' + noWrongHighlight(ctx, 'missing rowKey from other');
    });
  }
}

(async () => {
  for (const file of targets()) await suite(file);
  const n = s => results.filter(r => r.status === s).length;
  console.log('\nUNVERIFIED=' + n('UNVERIFIED') + ' (rowKey or hevyCatalog missing; never counted as PASS)');
  finish('tests/viewer-unknown-keys.cjs');
  if (STRICT && n('UNVERIFIED')) process.exitCode = 1;
})();
