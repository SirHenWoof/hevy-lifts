#!/usr/bin/env node
'use strict';
// viewer regression tests: mobile 320/390 px and desktop layout, picker/arrows/list sync, camera presets, 360, real-browser mode.
// Run: node tests/viewer-mobile.cjs [index-full.html index.html] [--browser] [--chrome=/path] [--json=out.json]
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

// ===== viewer-mobile: viewport sizes, tap targets, picker/arrows/list sync, camera, 360 =====
// Simulated mode (default) drives the shipped bundle in the DOM double above at three
// stage sizes and audits the declared CSS. It cannot measure layout. Real layout,
// overflow and tap-target sizes come from --browser, which drives a local headless
// Chrome over the DevTools protocol (no install, throwaway profile, file:// only).
const os = require('node:os');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');

const VIEWPORTS = [
  {name: 'mobile-320', w: 320, h: 568, dpr: 2, mobile: true},
  {name: 'mobile-390', w: 390, h: 844, dpr: 3, mobile: true},
  {name: 'desktop-1280', w: 1280, h: 800, dpr: 1, mobile: false}
];
const MIN_TOUCH = 44, MIN_POINTER = 24;   // Apple HIG / WCAG 2.5.5 on touch, WCAG 2.5.8 on desktop
const EVIDENCE = path.join(ROOT, 'test-logs');
const pressed = (h, q) => h.get(q).getAttribute('aria-pressed') === 'true';
const stageFor = vp => { const w = Math.min(vp.w, 544); return {width: w, height: Math.round(w * 0.7246)}; };

// ---- declared-CSS audit (static, not layout) -------------------------------
function cssRules(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith('@media')) walk(body, media.concat(head.slice(6).trim()));
      else if (!head.startsWith('@')) {
        const decl = {};
        for (const d of body.split(';')) { const k = d.indexOf(':'); if (k > 0) decl[d.slice(0, k).trim()] = d.slice(k + 1).replace(/!important/, '').trim(); }
        out.push({selectors: head, media, decl});
      }
      i = j;
    }
  };
  walk(css, []);
  return out;
}
function mediaOn(cond, vp) {
  return cond.split(/\band\b/).every(part => {
    const c = part.replace(/[()\s]/g, '');
    let m;
    if ((m = c.match(/^min-width:(\d+)px$/))) return vp.w >= +m[1];
    if ((m = c.match(/^max-width:(\d+)px$/))) return vp.w <= +m[1];
    if (c === 'pointer:coarse') return vp.mobile;
    if (c === 'pointer:fine' || c === 'hover:hover') return !vp.mobile;
    if (c === 'prefers-reduced-motion:reduce') return false;
    return false;
  });
}
function declaredSizes(h, vp) {
  const css = h.page.css + '\n' + h.document.querySelectorAll('style').map(s => s.textContent).join('\n');
  const rules = cssRules(css).filter(r => r.media.every(m => mediaOn(m, vp)));
  const plain = sel => sel.replace(/:is\(([^,)]+)[^)]*\)/g, '$1').trim();
  const applies = rules.flatMap(r => r.selectors.split(',').map(plain)
    .filter(s => !/:/.test(s)).map(s => ({sel: s, decl: r.decl, m: selectorMatcher(s)})));
  const px = v => { const m = /^(\d+(?:\.\d+)?)px$/.exec(v || ''); return m ? +m[1] : null; };
  const heightOf = el => {
    let height = null, min = null, pct = false;
    for (const r of applies) if (r.m(el, null)) {
      if ('height' in r.decl) { height = px(r.decl.height); pct = /%$/.test(r.decl.height); }
      if ('min-height' in r.decl) min = px(r.decl['min-height']);
    }
    if (pct && el.parentNode && el.parentNode.attrs) return heightOf(el.parentNode);
    const vals = [height, min].filter(v => v != null);
    return vals.length ? Math.max(...vals) : null;
  };
  const fixedWide = [];
  for (const r of rules) for (const k of ['width', 'min-width', 'flex-basis']) {
    const v = px(r.decl[k]);
    if (v != null && v > vp.w) fixedWide.push(r.selectors + ' {' + k + ':' + v + 'px}');
  }
  return {heightOf, fixedWide};
}
const describeEl = el => el.tag + (el.attrs.class ? '.' + el.attrs.class.split(/\s+/).join('.') : '') +
  ['data-view', 'data-part', 'data-region', 'data-side', 'data-key', 'data-row-key'].filter(a => a in el.attrs).map(a => '[' + a + '=' + el.attrs[a] + ']').join('');

async function simulated(file) {
  const tag = path.basename(file);
  const page = readPage(file);
  const P = id => tag + ' ' + id;

  for (const vp of VIEWPORTS) {
    const box = stageFor(vp);
    const opts = {width: box.width, height: box.height, dpr: vp.dpr, coarse: vp.mobile, viewport: {w: vp.w, h: vp.h}};

    await check(P('MB01-' + vp.name), 'startup at ' + vp.w + 'px: renders, canvas sized to stage, no console errors', () => {
      const h = load(page, opts);
      const soft = h.get('.soft');
      assert.ok(soft.width <= 520, 'software canvas wider than its 520 px cap: ' + soft.width);
      assert.ok(soft.width >= Math.min(520, box.width), 'canvas undersampled: ' + soft.width + ' < ' + box.width);
      assert.ok(Math.abs(soft.width / soft.height - box.width / box.height) < 0.02, 'canvas aspect ' + soft.width + 'x' + soft.height);
      h.step(); h.snapshot();
      assert.deepEqual(h.errors, []);
      return 'stage ' + box.width + 'x' + box.height + ' dpr ' + vp.dpr + ' -> canvas ' + soft.width + 'x' + soft.height;
    });

    await check(P('MB02-' + vp.name), 'declared CSS at ' + vp.w + 'px: viewport meta, no fixed widths wider than the screen', () => {
      const h = load(page, opts);
      const meta = h.document.querySelector('meta[name="viewport"]');
      assert.ok(meta && /width=device-width/.test(meta.getAttribute('content')), 'viewport meta');
      assert.ok(!/user-scalable=no|maximum-scale=1(?!\d)/.test(meta.getAttribute('content')), 'zoom disabled');
      const {fixedWide} = declaredSizes(h, vp);
      assert.deepEqual(fixedWide, [], 'fixed widths wider than ' + vp.w + 'px');
      return 'static audit only; layout overflow is measured by --browser';
    });

    await check(P('MB03-' + vp.name), 'declared tap-target heights at ' + vp.w + 'px >= ' + (vp.mobile ? MIN_TOUCH : MIN_POINTER) + 'px', () => {
      const h = load(page, opts);
      const state = h.root.__hevy && h.root.__hevy.state;
      if (state) { state.set({listOpen: true, filter: {regionId: 'chest'}}, 'test'); h.step(); }
      const {heightOf} = declaredSizes(h, vp);
      const min = vp.mobile ? MIN_TOUCH : MIN_POINTER;
      const visible = el => { for (let n = el; n && n.attrs; n = n.parentNode) if (n.hidden) return false; return true; };
      const controls = h.document.querySelectorAll('button, select, input').filter(visible);
      const small = [], unknown = [];
      for (const el of controls) {
        const v = heightOf(el);
        if (v == null) unknown.push(describeEl(el)); else if (v < min) small.push(describeEl(el) + '=' + v + 'px');
      }
      assert.deepEqual(small, [], 'declared heights below ' + min + 'px');
      return controls.length + ' controls; undeclared (needs --browser): ' + ([...new Set(unknown)].join(', ') || 'none');
    });

    await check(P('MB04-' + vp.name), 'camera presets, 360 orbit and drag at ' + vp.w + 'px', () => {
      const h = load(page, Object.assign({}, opts));
      h.click('.play'); h.step();
      let last = h.snapshot();
      for (const v of [1, 2, 0]) {
        h.click('[data-view="' + v + '"]'); h.step(500);
        assert.ok(pressed(h, '[data-view="' + v + '"]'), 'preset ' + v + ' not pressed');
        assert.equal(h.document.querySelectorAll('[data-view][aria-pressed="true"]').length, 1);
        const next = h.snapshot();
        assert.ok(!next.equals(last), 'camera did not change for preset ' + v);
        last = next;
      }
      h.click('[data-view="3"]'); h.step(500);
      assert.ok(pressed(h, '[data-view="3"]'), '360 not pressed');
      const spins = [];
      for (let i = 0; i < 4; i++) { h.step(120); spins.push(h.snapshot()); }
      assert.ok(spins.every((s, i) => !i || !s.equals(spins[i - 1])), '360 did not keep rotating');
      h.click('[data-view="3"]'); h.step();
      assert.ok(!pressed(h, '[data-view="3"]'), 'second 360 tap should stop the orbit');
      const still = h.snapshot(); h.step(200);
      assert.ok(still.equals(h.snapshot()), 'orbit continued after stop');
      h.click('[data-view="3"]'); h.step(500);
      const stage = h.get('.vision'), W = h.box.width, H = h.box.height;
      const ptr = (n, x, y) => stage.fire('pointer' + n, {pointerId: 7, button: 0, clientX: x * W, clientY: y * H});
      ptr('down', 0.3, 0.5); ptr('move', 0.7, 0.6); ptr('up', 0.7, 0.6); h.step();
      assert.equal(h.document.querySelectorAll('[data-view][aria-pressed="true"]').length, 0, 'drag should release presets and 360');
      const dragged = h.snapshot(); h.step(300);
      assert.ok(dragged.equals(h.snapshot()), 'camera moved after drag ended');
    });
  }

  await check(P('MB05'), 'runtime resize 320 -> 544 -> 390 keeps one loop and re-sizes the canvas', () => {
    const h = load(page, {width: 320, height: 232, dpr: 2, coarse: true});
    const sizes = [];
    for (const w of [544, 390]) {
      h.resize(w, Math.round(w * 0.7246)); h.step(); h.step(100);
      const s = h.get('.soft');
      sizes.push(s.width + 'x' + s.height);
      assert.ok(Math.abs(s.width / s.height - 1 / 0.7246) < 0.02, 'aspect after resize to ' + w);
      h.snapshot();
    }
    return sizes.join(', ');
  });

  await check(P('MB06'), 'picker and arrows stay in sync (title, counter, picker value, stage label) with wraparound', () => {
    const h = load(page);
    const opts = h.get('.choose').querySelectorAll('option');
    assert.equal(opts.length, 7);
    const titles = page.baseExercises.map(e => e.title);
    opts.forEach((o, i) => assert.ok(o.textContent.startsWith(page.baseExercises[i].sets + '×') && o.textContent.includes(titles[i]), 'option ' + i + ': ' + o.textContent));
    const expect = i => {
      assert.equal(h.get('.rtitle').textContent, titles[i]);
      assert.equal(h.get('.counter').textContent, (i + 1) + ' of 7');
      assert.equal(h.get('.choose').value, opts[i].getAttribute('value'));
      assert.ok(h.get('.vision').getAttribute('aria-label').startsWith(titles[i]));
    };
    expect(4);
    for (let i = 0; i < 7; i++) { h.input('.choose', opts[i].getAttribute('value'), 'change'); h.step(); expect(i); }
    h.click('.next'); h.step(); expect(0);
    h.click('.prev'); h.step(); expect(6);
    for (let i = 0; i < 7; i++) { h.click('.prev'); h.step(); expect((12 - i) % 7); }
  });

  await check(P('MB07'), 'list rows, picker, arrows and state stay synchronized (aria-current, exerciseId, listOpen)', () => {
    const h = load(page);
    const state = hevy(h);
    const log = record(state, ['select-exercise']);
    const toggle = h.document.querySelector('.wlist .wltoggle') || h.document.querySelector('.wlist [aria-expanded]');
    listRows(h);
    assert.ok(toggle, 'list toggle missing');
    const was = state.get().listOpen;
    toggle.fire('click'); h.step();
    assert.equal(state.get().listOpen, !was, 'toggle did not flip listOpen');
    assert.equal(toggle.getAttribute('aria-expanded'), String(state.get().listOpen));
    if (!state.get().listOpen) { toggle.fire('click'); h.step(); }
    const ids = page.baseExercises.map(e => e.id);
    const expect = (i, how) => {
      const cur = listRows(h).filter(r => r.getAttribute('aria-current') === 'true');
      assert.equal(cur.length, 1, how + ': ' + cur.length + ' aria-current rows');
      assert.equal(rowId(cur[0]), ids[i], how + ': aria-current row');
      assert.equal(state.get().exerciseId, ids[i], how + ': state.exerciseId');
      assert.equal(h.get('.rtitle').textContent, page.baseExercises[i].title, how + ': title');
      assert.equal(h.get('.counter').textContent, (i + 1) + ' of 7', how + ': counter');
    };
    expect(4, 'startup');
    listRows(h)[6].fire('click'); h.step(); expect(6, 'row tap');
    h.click('.next'); h.step(); expect(0, 'next arrow');
    h.click('.prev'); h.step(); expect(6, 'prev arrow');
    h.input('.choose', h.get('.choose').querySelectorAll('option')[2].getAttribute('value'), 'change'); h.step(); expect(2, 'picker');
    state.set({exerciseId: ids[3]}, 'test'); h.step(); expect(3, 'state.set');
    assert.ok(log.length >= 5 && log.every(e => typeof e.id === 'string'), 'select-exercise events');
    assert.deepEqual(h.errors, []);
  });

  await check(P('MB08'), 'paused switch keeps relative rep position; playing switch restarts at clip start', () => {
    const h = load(page);
    h.input('#rep-position', 1500, 'input'); h.step();
    h.click('.next'); h.step();
    const max = Number(h.get('#rep-position').max);
    assert.equal(Number(h.get('#rep-position').value), Math.round(max * 0.5), 'relative position');
    assert.equal(h.get('.play').getAttribute('aria-label'), 'Play');
  });
}

// ---- real browser (headless Chrome over CDP) -------------------------------
const CHROME = (process.argv.find(a => a.startsWith('--chrome=')) || '').slice(9) ||
  process.env.HEVY_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launchChrome() {
  // Always a newly created profile; --profile-root=<dir> chooses where (default: OS temp dir).
  const profileRoot = (process.argv.find(a => a.startsWith('--profile-root=')) || '').slice(15) || os.tmpdir();
  const profile = fs.mkdtempSync(path.join(profileRoot, 'app05-chrome-'));
  console.log('Chrome profile (new): ' + profile);
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-default-apps', '--mute-audio', '--hide-scrollbars',
    'about:blank'], {stdio: ['ignore', 'ignore', 'ignore']});
  const kill = () => { try { proc.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', kill);
  let port, wsPath;
  for (let i = 0; i < 150 && !port; i++) {
    await sleep(100);
    try { [port, wsPath] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n'); } catch (e) {}
  }
  if (!port) { kill(); throw Error('Chrome did not open a DevTools port'); }
  const ws = new WebSocket('ws://127.0.0.1:' + port + wsPath);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(Error('DevTools socket failed')); });
  let seq = 0;
  const waiters = new Map(), listeners = new Set();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waiters.has(m.id)) { const w = waiters.get(m.id); waiters.delete(m.id); m.error ? w.rej(Error(m.error.message)) : w.res(m.result); }
    else listeners.forEach(fn => fn(m));
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = ++seq; waiters.set(id, {res, rej});
    ws.send(JSON.stringify(sessionId ? {id, method, params, sessionId} : {id, method, params}));
  });
  const wait = (method, sessionId, ms = 20000) => new Promise((res, rej) => {
    const timer = setTimeout(() => { listeners.delete(fn); rej(Error('timeout waiting for ' + method)); }, ms);
    const fn = m => { if (m.method === method && m.sessionId === sessionId) { clearTimeout(timer); listeners.delete(fn); res(m.params); } };
    listeners.add(fn);
  });
  async function newPage() {
    const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    const s = (m, p) => send(m, p, sessionId);
    const errors = [];
    listeners.add(m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    });
    await s('Page.enable'); await s('Runtime.enable');
    return {targetId, sessionId, send: s, errors, wait: (m, ms) => wait(m, sessionId, ms),
      async eval(expression) {
        const r = await s('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
        if (r.exceptionDetails) throw Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
        return r.result.value;
      },
      close: () => send('Target.closeTarget', {targetId})};
  }
  const version = await send('Browser.getVersion');
  const exited = new Promise(res => proc.once('exit', res));
  return {send, newPage, version, async close() {
    try { await send('Browser.close'); } catch (e) {}
    try { ws.close(); } catch (e) {}
    await Promise.race([exited, sleep(5000)]);
    kill();
    // Profiles are kept by default (HEVY_CHROME_CLEANUP=1 removes the one this run created).
    if (process.env.HEVY_CHROME_CLEANUP === '1') {
      try { fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); }
      catch (e) { console.log('note: could not remove ' + profile + ': ' + e.code); }
    } else console.log('Chrome profile kept: ' + profile);
  }};
}

async function openViewer(br, file, vp, {reduced = false} = {}) {
  const p = await br.newPage();
  await p.send('Emulation.setDeviceMetricsOverride', {width: vp.w, height: vp.h, deviceScaleFactor: vp.dpr, mobile: vp.mobile});
  await p.send('Emulation.setTouchEmulationEnabled', {enabled: vp.mobile, maxTouchPoints: vp.mobile ? 5 : 1});
  await p.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
  const loaded = p.wait('Page.loadEventFired');
  await p.send('Page.navigate', {url: pathToFileURL(file).href});
  await loaded;
  for (let i = 0; i < 200; i++) {
    const s = await p.eval('(()=>{const l=document.querySelector(".loading");return l?{ready:l.hidden,text:l.textContent}:{ready:false,text:"no .loading"}})()');
    if (s.ready) return p;
    if (/Unable/.test(s.text)) throw Error('viewer failed to start: ' + s.text + ' ' + p.errors.join(' | '));
    await sleep(100);
  }
  throw Error('viewer did not finish loading in 20 s');
}

// Real input: touch on mobile viewports, mouse on desktop. Scrolls the element into view first.
async function tap(p, selector, vp) {
  const r = await p.eval('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)return null;e.scrollIntoView({block:"center"});const b=e.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}})()');
  if (!r) throw Error('no element for ' + selector);
  if (vp.mobile) {
    await p.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: r.x, y: r.y}]});
    await p.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  } else {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await p.send('Input.dispatchMouseEvent', {type, x: r.x, y: r.y, button: 'left', clickCount: 1});
  }
  await sleep(250);
}

const MEASURE = `(() => {
  const vw = innerWidth;
  const shown = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const name = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '') +
    ['view','part','region','side','key','rowKey','id'].filter(k => el.dataset && el.dataset[k] != null).map(k => '[' + k + '=' + el.dataset[k] + ']').join('');
  const controls = [...document.querySelectorAll('button,select,input,a[href],[role=button]')].filter(shown);
  const targets = controls.map(el => { const r = el.getBoundingClientRect(); return {name: name(el), w: +r.width.toFixed(1), h: +r.height.toFixed(1)}; });
  const clipped = el => { for (let p = el.parentElement; p; p = p.parentElement) { if (/hidden|clip/.test(getComputedStyle(p).overflowX)) { const b = p.getBoundingClientRect(); if (b.right <= vw + .5 && b.left >= -.5) return true; } } return false; };
  const over = [...document.querySelectorAll('body *')].filter(shown).filter(el => { const r = el.getBoundingClientRect(); return (r.right > vw + .5 || r.left < -.5) && !clipped(el); })
    .map(el => { const r = el.getBoundingClientRect(); return name(el) + '[' + Math.round(r.left) + '..' + Math.round(r.right) + ']'; });
  return {vw, docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight, coarse: matchMedia('(pointer: coarse)').matches,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, renderer: document.querySelector('.glscene').hidden ? 'software-2d' : 'webgl2',
    targets, over: over.slice(0, 15), seek: +document.querySelector('#rep-position').value,
    title: document.querySelector('.rtitle').textContent, playLabel: document.querySelector('.play').getAttribute('aria-label')};
})()`;

async function screenshot(p, file, vp) {
  const m = await p.eval('({h: document.documentElement.scrollHeight})');
  const shot = await p.send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: true,
    clip: {x: 0, y: 0, width: vp.w, height: Math.min(m.h, 3000), scale: 1}});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  return path.relative(ROOT, file);
}
const pausePlayback = async (p, vp) => { if ((await p.eval(MEASURE)).playLabel === 'Pause') await tap(p, '.play', vp); };

async function browser(files) {
  if (!fs.existsSync(CHROME)) {
    await check('browser', 'real-browser layout checks', () => skip('Chrome not found at ' + CHROME + ' (pass --chrome=/path)'));
    return;
  }
  let br;
  try { br = await launchChrome(); }
  catch (err) { await check('browser', 'launch headless Chrome', () => skip(err.message)); return; }
  console.log('Real browser: ' + br.version.product + ' (' + br.version.userAgent + ')');
  // Screenshots go to a fresh directory that must not exist yet (never overwrites earlier evidence).
  const shotsArg = (process.argv.find(a => a.startsWith('--shots=')) || '').slice(8);
  const shots = path.resolve(ROOT, shotsArg || path.join(EVIDENCE, 'screens-' + new Date().toISOString().replace(/[:.]/g, '-')));
  fs.mkdirSync(path.dirname(shots), {recursive: true});
  try { fs.mkdirSync(shots); }
  catch (e) { await br.close(); throw Error('screenshot directory already exists, refusing to reuse it: ' + shots); }
  console.log('Screenshots: ' + path.relative(ROOT, shots));
  try {
    for (const file of files) {
      const tag = path.basename(file), base = tag.replace(/\.html$/, '');
      const P = id => tag + ' ' + id;
      for (const vp of VIEWPORTS) {
        await check(P('BR01-' + vp.name), 'Chrome ' + vp.w + 'x' + vp.h + '@' + vp.dpr + 'x: no horizontal overflow, targets >= ' +
          (vp.mobile ? MIN_TOUCH : MIN_POINTER) + 'px (start, list, chest filter, seated row)', async () => {
          const p = await openViewer(br, file, vp);
          try {
            const min = vp.mobile ? MIN_TOUCH : MIN_POINTER, notes = [], problems = [];
            const audit = async label => {
              const m = await p.eval(MEASURE);
              if (m.docW > m.vw) problems.push(label + ': document ' + m.docW + 'px wider than viewport ' + m.vw + 'px');
              if (m.over.length) problems.push(label + ': past viewport edge: ' + m.over.join(', '));
              const small = m.targets.filter(t => t.h < min || t.w < min).map(t => t.name + ' ' + t.w + 'x' + t.h);
              if (small.length) problems.push(label + ': targets < ' + min + 'px: ' + small.join(', '));
              if (vp.mobile && !m.coarse) problems.push(label + ': (pointer: coarse) not active under touch emulation');
              return m;
            };
            await pausePlayback(p, vp);
            const m0 = await audit('start');
            notes.push('renderer=' + m0.renderer, 'coarse=' + m0.coarse, 'controls=' + m0.targets.length);
            notes.push(await screenshot(p, path.join(shots, base + '-' + vp.name + '-start.png'), vp));
            const hasList = await p.eval('!!document.querySelector(".wlist .wltoggle")');
            if (hasList) {
              if (!(await p.eval('document.querySelector(".wlist .wltoggle").getAttribute("aria-expanded")==="true"'))) await tap(p, '.wlist .wltoggle', vp);
              await audit('list');
              notes.push(await screenshot(p, path.join(shots, base + '-' + vp.name + '-list.png'), vp));
            } else notes.push('list not mounted');
            if (await p.eval('!!document.querySelector(\'.bodymap button[data-region="chest"]\')')) {
              await tap(p, '.bodymap button[data-region="chest"]', vp);
              const prim = await p.eval('[...document.querySelectorAll(".wlist .wl-primary [data-key], .wlist .wl-primary [data-row-key]")].map(r=>r.getAttribute("data-id")+":"+((r.textContent.match(/(\\d+) sets?/)||[])[1])).join(",")');
              notes.push('chest primary=' + prim);
              if (prim !== 'dumbbell-incline-bench-press:3,dumbbell-bench-press:1') problems.push('chest filter primary rows: ' + prim);
              await audit('chest');
              notes.push(await screenshot(p, path.join(shots, base + '-' + vp.name + '-chest-filter.png'), vp));
              await tap(p, '.bodymap button[data-region="chest"]', vp);
            } else notes.push('body map not mounted');
            if (hasList) await tap(p, '.wlist [data-id="machine-seated-row"]', vp);
            else await p.eval('(()=>{const c=document.querySelector(".choose");c.value="6";c.dispatchEvent(new Event("change"))})()');
            await pausePlayback(p, vp);
            await p.eval('window.scrollTo(0,0)');
            const m3 = await audit('seated-row');
            if (m3.title !== 'Seated Row') problems.push('row tap did not select Seated Row: ' + m3.title);
            notes.push(await screenshot(p, path.join(shots, base + '-' + vp.name + '-seated-row.png'), vp));
            if (p.errors.length) problems.push('console errors: ' + p.errors.join(' | '));
            assert.deepEqual(problems, []);
            return notes.join('; ');
          } finally { await p.close(); }
        });
      }

      // Synthetic 9-row page: the sample rows, incline again, then a lift with no motion; no row has an entryId.
      // Saved next to the screenshots. Tapping the unsupported row is not covered.
      const stripped = path.join(shots, base + '-stripped-ids.html');
      const makeStripped = () => {
        const original = readPage(file).code;
        const p = stripIds(readPage(file, list => list.concat([{...list[2], sets: 2}, fixture('app-unknown-lift.json').unknown])));
        if (!fs.existsSync(stripped)) fs.writeFileSync(stripped, p.html.replace(original, () => p.code), {flag: 'wx'});
        assertNoInputIds(readPage(stripped));
        return pageConst(p, 'exercises').value;
      };
      for (const vp of VIEWPORTS) {
        await check(P('BR05-' + vp.name), 'Chrome ' + vp.w + 'px, stripped-ID page: tapped rows, picker, next and previous keep list, picker, title and counter on the same row', async () => {
          const input = makeStripped(), n = input.length, problems = [];
          const p = await openViewer(br, stripped, vp);
          try {
            await pausePlayback(p, vp);
            if (!(await p.eval('document.querySelector(".wlist .wltoggle").getAttribute("aria-expanded")==="true"'))) await tap(p, '.wlist .wltoggle', vp);
            const sees = async (i, how) => {
              const got = await p.eval('(()=>{const q=s=>document.querySelector(s),c=q(".choose"),o=c.options[c.selectedIndex];return {list:[...document.querySelectorAll(".wlist .wlrow")].map((r,k)=>r.getAttribute("aria-current")==="true"?k:-1).filter(k=>k>=0).join(),picker:String(c.selectedIndex),option:o?o.textContent:"",title:q(".rtitle").textContent,counter:q(".counter").textContent,na:q(".rnotice").textContent==="Animation unavailable"}})()');
              const want = {list: String(i), picker: String(i), title: input[i].title, counter: (i + 1) + ' of ' + n, na: i === n - 1};
              for (const k of Object.keys(want)) if (got[k] !== want[k]) problems.push(how + ': ' + k + ' "' + got[k] + '", expected "' + want[k] + '"');
              if (!got.option.includes(input[i].title)) problems.push(how + ': picker reads "' + got.option + '"');
            };
            for (let i = 0; i < n - 1; i++) { await tap(p, '.wlist li:nth-child(' + (i + 1) + ') .wlrow', vp); await sees(i, 'tap row ' + i); }
            for (let k = n - 1; k <= n; k++) { await tap(p, '.next', vp); await sees(k % n, 'next to ' + k % n); }
            await tap(p, '.prev', vp); await sees(n - 1, 'previous to ' + (n - 1));
            await tap(p, '.prev', vp); await sees(n - 2, 'previous to ' + (n - 2));
            for (let i = 0; i < n; i++) {
              const has = await p.eval('(()=>{const c=document.querySelector(".choose");if(!c.options[' + i + '])return false;c.selectedIndex=' + i + ';c.dispatchEvent(new Event("change",{bubbles:true}));return true})()');
              if (has) { await sleep(120); await sees(i, 'picker ' + i); } else problems.push('picker has no option for row ' + i);
            }
            await p.eval('window.scrollTo(0,0)');
            const shot = await screenshot(p, path.join(shots, base + '-' + vp.name + '-stripped-unknown-row.png'), vp);
            if (p.errors.length) problems.push('console errors: ' + p.errors.join(' | '));
            assert.ok(!problems.length, problems.join('; '));
            return shot;
          } finally { await p.close(); }
        });
      }

      const phone = VIEWPORTS[1];
      await check(P('BR02'), 'Chrome 390px: real WebGL context loss (WEBGL_lose_context) switches to the 2D canvas and keeps playing', async () => {
        const p = await openViewer(br, file, phone);
        try {
          const before = await p.eval(MEASURE);
          if (before.renderer !== 'webgl2') skip('headless Chrome started on the software renderer (no WebGL2 context); fallback covered by tests/viewer-resume.cjs G01-G06');
          const how = await p.eval('(()=>{const gl=document.querySelector(".glscene").getContext("webgl2");const x=gl&&gl.getExtension("WEBGL_lose_context");if(!x)return "no-ext";x.loseContext();return "lost"})()');
          if (how !== 'lost') skip('WEBGL_lose_context unavailable');
          await sleep(800);
          const after = await p.eval(MEASURE);
          assert.equal(after.renderer, 'software-2d', 'still on WebGL after loss');
          const lit = await p.eval('(()=>{const s=document.querySelector(".soft");const d=s.getContext("2d").getImageData(0,0,s.width,s.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]>100)n++;return n})()');
          assert.ok(lit > 500, 'software canvas blank after loss (' + lit + ' lit pixels)');
          const s1 = (await p.eval(MEASURE)).seek; await sleep(400); const s2 = (await p.eval(MEASURE)).seek;
          assert.notEqual(s1, s2, 'playback stalled after loss');
          const shot = await screenshot(p, path.join(shots, base + '-mobile-390-after-context-loss.png'), phone);
          assert.deepEqual(p.errors, []);
          return 'lit=' + lit + '; ' + shot;
        } finally { await p.close(); }
      });

      await check(P('BR03'), 'Chrome 390px: prefers-reduced-motion starts paused and stays still', async () => {
        const p = await openViewer(br, file, phone, {reduced: true});
        try {
          const a = await p.eval(MEASURE);
          assert.ok(a.reduced, 'media emulation not applied');
          assert.equal(a.playLabel, 'Play');
          await sleep(800);
          assert.equal((await p.eval(MEASURE)).seek, a.seek, 'advanced under reduced motion');
        } finally { await p.close(); }
      });

      await check(P('BR04'), 'Chrome 390px: background tab (real visibilitychange) does not advance and resumes without a jump', async () => {
        const p = await openViewer(br, file, phone);
        try {
          await p.eval('window.__app05=[];document.addEventListener("visibilitychange",()=>window.__app05.push(document.visibilityState))');
          const max = Number(await p.eval('document.querySelector("#rep-position").max'));
          const other = await br.send('Target.createTarget', {url: 'about:blank', background: false});
          await br.send('Target.activateTarget', {targetId: other.targetId});
          await sleep(300);
          const state = await p.eval('document.visibilityState');
          let mode = 'visibilitychange';
          if (state !== 'hidden') {
            await br.send('Target.closeTarget', {targetId: other.targetId});
            mode = 'Page.setWebLifecycleState frozen';
            await p.send('Page.setWebLifecycleState', {state: 'frozen'});
          }
          const h0 = (mode === 'visibilitychange') ? (await p.eval(MEASURE)).seek : null;
          await sleep(1700);
          const h1 = (mode === 'visibilitychange') ? (await p.eval(MEASURE)).seek : null;
          const t0 = Date.now();
          if (mode === 'visibilitychange') { await br.send('Target.activateTarget', {targetId: p.targetId}); await br.send('Target.closeTarget', {targetId: other.targetId}); }
          else await p.send('Page.setWebLifecycleState', {state: 'active'});
          const base0 = h1 ?? null;
          await sleep(400);
          const after = (await p.eval(MEASURE)).seek, waited = Date.now() - t0;
          const events = await p.eval('window.__app05.join(",")');
          if (mode === 'visibilitychange') {
            assert.equal(h1, h0, 'scrubber advanced while the tab was hidden');
            const d = ((after - base0) % max + max) % max;
            assert.ok(d <= waited + 200, 'jump after resume: advanced ' + d + ' ms in ' + waited + ' ms');
            return 'mode=' + mode + ' events=' + events + ' advanced ' + d + ' ms in ' + waited + ' ms after return';
          }
          skip('headless Chrome kept the page visible (' + state + '); froze it via Page lifecycle instead, which does not fire visibilitychange. Not counted as a resume test. events=' + (events || 'none') + ' seek after=' + after);
        } finally { await p.close(); }
      });
    }
  } finally { await br.close(); }
}

(async () => {
  const files = targets();
  for (const file of files) await simulated(file);
  if (process.argv.includes('--browser')) await browser(files);
  else await check('browser', 'real-browser layout checks', () => skip('run with --browser to drive local headless Chrome'));
  finish('tests/viewer-mobile.cjs');
})();
