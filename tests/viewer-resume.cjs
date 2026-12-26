#!/usr/bin/env node
'use strict';
// viewer regression tests: background resume, graphics fallback, reduced motion, scrubbing, half speed.
// Run: node tests/viewer-resume.cjs [index-full.html index.html] [--json=out.json]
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

// ===== viewer-resume: background resume, graphics fallback, reduced motion, scrubbing, speed =====
const seekMs = h => Number(h.get('#rep-position').value);
const label = h => h.get('.play').getAttribute('aria-label');
const softShown = h => !h.get('.soft').hidden && h.get('.glscene').hidden;
// Advance helper that respects the player's 150 ms per-frame clamp.
const run = (h, ms, frame = 100) => { for (let left = ms; left > 0; left -= frame) h.step(Math.min(frame, left)); };
const loopDelta = (a, b, max) => ((b - a) % max + max) % max;

async function suite(file) {
  const tag = path.basename(file);
  const page = readPage(file);
  const P = id => tag + ' ' + id;

  await check(P('R01'), 'hidden->visible while playing: no frames while hidden, no time jump after 60 s away', () => {
    const h = load(page);
    h.step(); h.step(100);
    const before = seekMs(h);
    h.document.hidden = true; h.document.fire('visibilitychange'); h.step();
    const frozen = seekMs(h);
    assert.ok(frozen - before <= 60, 'advanced while hiding: ' + (frozen - before) + ' ms');
    for (let i = 0; i < 60; i++) h.step(1000);
    assert.equal(h.queued(), 0, 'animation frames requested while hidden');
    assert.equal(seekMs(h), frozen, 'time moved while hidden');
    h.document.hidden = false; h.document.fire('visibilitychange'); h.step();
    assert.equal(seekMs(h), frozen, 'first visible frame must not jump');
    h.step(100);
    assert.equal(loopDelta(frozen, seekMs(h), Number(h.get('#rep-position').max)), 100, 'resume step');
    assert.equal(label(h), 'Pause', 'still playing after resume');
  });

  await check(P('R02'), 'hidden->visible at half speed resumes at half rate', () => {
    const h = load(page);
    h.click('.speed'); h.step(); h.step(100);
    h.document.hidden = true; h.document.fire('visibilitychange'); h.step(5000);
    const frozen = seekMs(h);
    h.document.hidden = false; h.document.fire('visibilitychange'); h.step(); h.step(100);
    assert.equal(loopDelta(frozen, seekMs(h), Number(h.get('#rep-position').max)), 50);
  });

  await check(P('R03'), 'hidden while paused stays paused at the same position after return', () => {
    const h = load(page);
    h.input('#rep-position', 1234, 'input'); h.step();
    h.document.hidden = true; h.document.fire('visibilitychange'); h.step(30000);
    h.document.hidden = false; h.document.fire('visibilitychange'); run(h, 1000);
    assert.equal(seekMs(h), 1234);
    assert.equal(label(h), 'Play');
  });

  await check(P('R04'), 'state.playback stays continuous across resume (state.t matches scrubber)', () => {
    const h = load(page);
    const state = hevy(h);
    h.step(); h.step(100);
    h.document.hidden = true; h.document.fire('visibilitychange'); h.step(20000);
    const t0 = state.get().t;
    h.document.hidden = false; h.document.fire('visibilitychange'); h.step(); h.step(100);
    const t1 = state.get().t;
    assert.ok(Math.abs(t1 - t0 - 0.1) < 1e-6 || t1 < t0, 'state.t jumped by ' + (t1 - t0).toFixed(3) + ' s');
    assert.equal(Math.round(t1 * 1000), seekMs(h), 'state.t and scrubber disagree');
    assert.equal(state.get().playing, true);
  });

  await check(P('R05'), 'offscreen->onscreen (IntersectionObserver) resumes without a time jump', () => {
    const h = load(page, {intersection: true});
    h.step(); h.step(100);
    h.setIntersecting(false); h.step();
    const frozen = seekMs(h);
    run(h, 10000, 1000);
    assert.equal(seekMs(h), frozen, 'advanced while offscreen');
    h.setIntersecting(true); h.step();
    assert.equal(seekMs(h), frozen, 'jump on return');
    h.step(100);
    assert.equal(loopDelta(frozen, seekMs(h), Number(h.get('#rep-position').max)), 100);
  });

  await check(P('R06'), 'suspended frame clock (30 s gap, no visibility event) advances at most 150 ms', () => {
    const h = load(page);
    h.step(); h.step(100);
    const a = seekMs(h);
    h.step(30000);
    const d = loopDelta(a, seekMs(h), Number(h.get('#rep-position').max));
    assert.ok(d <= 150, 'jumped ' + d + ' ms');
    return 'jump=' + d + ' ms (player clamp)';
  });

  await check(P('G01'), 'WebGL context loss while playing at 320 px: 2D canvas shown, playback continues', () => {
    const h = load(page, {gpu: true, width: 320});
    assert.ok(h.gpuDraws() > 0 && h.get('.soft').hidden, 'expected WebGL path first');
    assert.ok(h.get('.glscene').fire('webglcontextlost'), 'loss not preventDefault-ed');
    h.step();
    assert.ok(softShown(h), 'software canvas not shown');
    const a = h.snapshot(), s0 = seekMs(h);
    h.step(100); h.step(100);
    assert.ok(seekMs(h) > s0, 'playback stalled after loss');
    assert.ok(!a.equals(h.snapshot()), 'software frame did not update');
    assert.deepEqual(h.errors, []);
  });

  await check(P('G02'), 'context loss preserves muscle isolation, camera preset and 360 spin', () => {
    const h = load(page, {gpu: true});
    h.click('[data-part="1"]'); h.click('[data-view="3"]'); run(h, 600);
    h.get('.glscene').fire('webglcontextlost'); h.step();
    assert.ok(softShown(h));
    assert.equal(h.get('[data-part="1"]').getAttribute('aria-pressed'), 'true', 'isolation lost');
    assert.equal(h.get('[data-view="3"]').getAttribute('aria-pressed'), 'true', '360 lost');
    assert.equal(label(h), 'Pause');
    const a = h.snapshot(); h.step(200); h.step(200);
    assert.ok(!a.equals(h.snapshot()), '360 stopped rotating after loss');
  });

  await check(P('G03'), 'after context loss every exercise renders in software', () => {
    const h = load(page, {gpu: true, reduced: true});
    h.get('.glscene').fire('webglcontextlost'); h.step();
    let last = h.snapshot();
    for (let i = 0; i < 7; i++) {
      h.input('.choose', (i + 5) % 7, 'change'); h.step();
      const next = h.snapshot();
      assert.ok(!next.equals(last), 'no change for exercise ' + ((i + 5) % 7));
      last = next;
    }
    assert.ok(softShown(h));
  });

  await check(P('G04'), 'GPU draw throwing mid-session falls back to 2D without a startup error', () => {
    const h = load(page, {gpu: true, glThrowAfter: 3});
    run(h, 600);
    assert.ok(softShown(h), 'no fallback after draw failure');
    h.snapshot();
    assert.ok(h.get('.loading').hidden);
  });

  await check(P('G05'), 'repeated context-loss events keep a single animation loop', () => {
    const h = load(page, {gpu: true});
    for (let i = 0; i < 3; i++) { h.get('.glscene').fire('webglcontextlost'); h.step(); }
    run(h, 500);
    assert.ok(softShown(h));
    assert.ok(h.queued() <= 1);
  });

  await check(P('G06'), 'no WebGL at all: software renderer from the first frame', () => {
    const h = load(page, {gpu: false});
    assert.ok(softShown(h));
    h.snapshot();
  });

  await check(P('M01'), 'reduced motion starts paused, does not advance, presets apply instantly', () => {
    const h = load(page, {reduced: true});
    assert.equal(label(h), 'Play');
    const s = seekMs(h);
    run(h, 2000);
    assert.equal(seekMs(h), s, 'advanced under reduced motion');
    h.click('[data-view="1"]'); h.step();
    const a = h.snapshot(); run(h, 600);
    assert.ok(a.equals(h.snapshot()), 'camera animated under reduced motion');
    h.click('.play'); h.step(); h.step(100);
    assert.ok(seekMs(h) > s, 'play should still work under reduced motion');
  });

  await check(P('M02'), 'reduced motion reflected in state.playing=false at startup', () => {
    const h = load(page, {reduced: true});
    assert.equal(hevy(h).get().playing, false);
  });

  await check(P('S01'), 'scrubbing pauses, sets phase/clock/aria-valuetext, clamps to [0, duration]', () => {
    const h = load(page);
    const cue = '#rep-position';
    h.input(cue, 1000, 'input'); h.step();
    assert.equal(label(h), 'Play');
    assert.equal(h.get('.rphase').textContent, 'Lowering');
    assert.equal(h.get('.rclock').textContent, '1.0 / 3.0 s');
    assert.ok(h.get(cue).getAttribute('aria-valuetext').startsWith('Lowering, 1.00'));
    const bars = h.get('[data-part="1"] .track span').style.transform;
    h.input(cue, 3000, 'input'); h.step();
    assert.equal(h.get('.rphase').textContent, 'Lockout');
    assert.notEqual(h.get('[data-part="1"] .track span').style.transform, bars, 'activation bars did not follow scrub');
    h.input(cue, 2000, 'input'); h.step();
    h.input(cue, 99999, 'input'); h.step();
    assert.equal(seekMs(h), 3000);
    h.input(cue, -50, 'input'); h.step();
    assert.equal(seekMs(h), 0);
    run(h, 500);
    assert.equal(seekMs(h), 0, 'moved after scrub');
  });

  await check(P('S02'), 'scrub frames differ at bottom, mid-rep and top for every exercise', () => {
    const h = load(page);
    for (let i = 0; i < 7; i++) {
      h.input('.choose', i, 'change'); h.step();
      const max = Number(h.get('#rep-position').max), shots = [];
      for (const f of [0, 0.5, 0.999]) { h.input('#rep-position', Math.round(max * f), 'input'); h.step(); shots.push(h.snapshot()); }
      assert.ok(!shots[0].equals(shots[1]) && !shots[1].equals(shots[2]), 'static pose for exercise ' + i);
    }
  });

  await check(P('S03'), 'half speed: 0.5x label, half rate, toggles back to 1x', () => {
    const h = load(page);
    h.click('.speed');
    assert.equal(h.get('.speed').textContent, '0.5×');
    assert.ok(/Half speed/.test(h.get('.speed').getAttribute('aria-label')));
    h.input('#rep-position', 0, 'input'); h.click('.play'); h.step();
    run(h, 1000);
    assert.equal(seekMs(h), 500);
    h.click('.speed'); h.step(100);
    assert.equal(h.get('.speed').textContent, '1×');
    assert.equal(seekMs(h), 600);
  });

  await check(P('S04'), 'state contract: scrub emits playback {playing:false}, speed emits playback {speed:0.5}', () => {
    const h = load(page);
    const state = hevy(h);
    const log = record(state, ['playback']);
    h.input('#rep-position', 500, 'input');
    h.click('.speed');
    assert.ok(log.some(e => e.playing === false && Math.abs(e.t - 0.5) < 1e-9), 'scrub event');
    assert.ok(log.some(e => e.speed === 0.5), 'speed event');
  });
}

(async () => {
  for (const file of targets()) await suite(file);
  finish('tests/viewer-resume.cjs');
})();
