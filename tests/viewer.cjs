#!/usr/bin/env node
'use strict';

// Run "node tests/viewer.cjs [path/to/index.html]" on a trusted build.
// The actual bundled renderer writes to an in-memory RGBA buffer. The DOM,
// timing and WebGL APIs below are test doubles. Check CSS and shaders on-device.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const filename = process.argv[2] || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(filename, 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
assert.equal(scripts.length, 1, 'Expected one embedded viewer script');
const source = new vm.Script('((Math) => {\n' + scripts[0][1] + '\n})(Math);', {filename});
const width = 320, height = 232;

function target(object) {
  const listeners = new Map();
  object.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  object.fire = (type, props = {}) => {
    let canceled = false;
    const e = {type, target: object, preventDefault() { canceled = true; }, ...props};
    for (const fn of listeners.get(type) || []) fn(e);
    return canceled;
  };
  return object;
}

// Only the plain tags, IDs, classes, attributes and descendant selectors used
// here are supported. Parse the shipped controls so missing markup breaks CI.
function matches(el, token) {
  if (token[0] === '#') return token.slice(1) === el.attrs.id;
  if (token[0] === '.') return (el.attrs.class || '').split(/\s+/).includes(token.slice(1));
  const attr = token.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
  if (attr) return attr[1] in el.attrs && (attr[2] === undefined || el.attrs[attr[1]] === attr[2]);
  return token === el.tag;
}

function load({gpu = false, reduced = false} = {}) {
  let now = 0, pending = [], gpuDraws = 0;
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    drawElements() { gpuDraws++; }
  }, {get: (obj, key) => obj[key] || (() => ({}))});
  function make(tag, attrs = {}) {
    const el = target({
      tag, attrs, children: [], textContent: '', value: attrs.value || '',
      hidden: 'hidden' in attrs, clientWidth: width, clientHeight: height,
      style: {setProperty(k, v) { this[k] = v; }},
      getBoundingClientRect: () => ({width, height, left: 0, top: 0}),
      getAttribute: key => attrs[key] ?? null,
      setAttribute(key, v) { attrs[key] = String(v); },
      setPointerCapture() { throw Error('Pointer no longer active'); },
      querySelectorAll(query) {
        const walk = node => node.children.flatMap(child => [child, ...walk(child)]);
        return query.split(/\s+/).reduce((nodes, token) =>
          nodes.flatMap(walk).filter(child => matches(child, token)), [el]);
      },
      querySelector(q) { return el.querySelectorAll(q)[0] || null; }
    });
    if (tag === 'canvas') {
      el.width = Number(attrs.width) || width;
      el.height = Number(attrs.height) || height;
      const software = {
        createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
        putImageData(img) { el.rgba = img.data; },
        drawImage(buf) { el.rgba = buf.rgba; }
      };
      el.getContext = type => type === '2d' ? software : gpu && type === 'webgl2' ? gl : null;
    }
    return el;
  }
  const document = make('document');
  document.readyState = 'complete';
  document.createElement = make;
  document.getElementById = id => document.querySelector('#' + id);
  const stack = [document];
  const markup = html.replace(scripts[0][0], '').replace(/<!--[\s\S]*?-->|<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  for (const [token] of markup.matchAll(/<[^>]+>|[^<]+/g)) {
    if (token.startsWith('<!')) continue;
    if (token.startsWith('</')) { stack.pop(); continue; }
    const parent = stack[stack.length - 1];
    if (token[0] !== '<') { parent.textContent += token.trim(); continue; }
    const tag = token.match(/^<([\w-]+)/)[1].toLowerCase();
    const attrs = {};
    for (const [, key, a, b] of token.matchAll(/\s([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)) {
      attrs[key] = a ?? b ?? '';
    }
    const child = make(tag, attrs);
    parent.children.push(child);
    if (!token.endsWith('/>') && !/^(meta|link|input|br|img|hr|source|base|wbr)$/.test(tag)) stack.push(child);
  }

  // No streaming APIs, atob, Blob, ResizeObserver, devicePixelRatio or network.
  const win = target({document, console, performance: {now: () => now},
    requestAnimationFrame: fn => pending.push(fn)});
  if (reduced) win.matchMedia = () => ({matches: true});
  win.window = win;
  source.runInNewContext(win);
  const get = q => {
    const el = document.querySelector(q);
    assert.ok(el, 'Missing ' + q);
    return el;
  };
  const step = (ms = 60) => {
    now += ms;
    const work = pending;
    pending = [];
    for (const fn of work) fn(now);
    assert.ok(pending.length <= 1, 'Duplicate animation loop');
  };
  const click = q => get(q).fire('click');
  const input = (q, value, event) => {
    get(q).value = String(value);
    get(q).fire(event);
  };
  assert.ok(get('.loading').hidden, 'Startup failed: ' + get('.loading').textContent);
  return {get, step, click, input, document, gpuDraws: () => gpuDraws};
}

const exercises = [
  ['Seated Row', 3, 'Lats', 3400],
  ['Triceps Rope Pushdown', 2, 'Triceps', 3000],
  ['Incline Bench Press', 2, 'Upper chest', 3000],
  ['Shoulder Press', 3, 'Delts', 3000],
  ['Bench Press', 3, 'Chest', 3000],
  ['Bicep Curl', 2, 'Biceps', 3000],
  ['Stretching', 1, 'Chest', 5000]
];

function softwareTest() {
  const {get, step, click, input, document} = load();
  const slider = '#rep-position', cue = get(slider);
  const active = q => get(q).getAttribute('aria-pressed') === 'true';
  const stage = get('.vision');
  const pointer = (name, x, y) => stage.fire('pointer' + name, {
    pointerId: 1, button: 0, clientX: x * width, clientY: y * height
  });
  const snapshot = () => {
    const data = get('.soft').rgba;
    assert.ok(data && data.length === width * height * 4, 'Missing software frame');
    assert.ok(data.some((v, i) => i % 4 === 0 && v > 100), 'Blank frame');
    return Buffer.from(data);
  };
  const check = i => {
    const [title, sets, muscle, duration] = exercises[i];
    assert.equal(get('.rtitle').textContent, title);
    assert.ok(stage.getAttribute('aria-label').includes(title));
    assert.equal(get('.counter').textContent, (i + 1) + ' of 7');
    assert.ok(get('.equipment').textContent.endsWith(sets === 1 ? ' 1 set' : ' ' + sets + ' sets'));
    assert.equal(+get('.choose').value, i);
    assert.equal(+cue.max, duration);
    assert.equal(get('[data-part="1"] span').textContent, muscle);
    assert.equal(get('.rmheading span').textContent, title === 'Stretching' ? 'Simulated stretch' : 'Simulated activation');
    assert.ok(active('[data-view="0"]') && get('.rall').hidden, 'View or muscle was not reset');
  };
  assert.equal(get('.choose').querySelectorAll('option').length, 7);
  assert.equal(get('.soft').hidden, false);
  check(4);
  step();
  click('.play'); step();
  assert.equal(get('.play').getAttribute('aria-label'), 'Play');
  const normal = snapshot();
  pointer('down', 0.55, 0.50); pointer('up', 0.55, 0.50); step();
  assert.ok(active('[data-part="1"]'), 'Picking chest failed');
  assert.ok(!snapshot().equals(normal), 'Isolating chest did not change the model');
  click('.rall'); step();
  assert.ok(snapshot().equals(normal), 'Clearing isolation should restore the model');
  click('.speed');
  assert.equal(get('.speed').textContent, '0.5×');
  input(slider, 1000, 'input'); step();
  assert.equal(get('.rphase').textContent, 'Lowering');
  let last = snapshot();
  for (const index of [1, 2, 3]) {
    const view = '[data-view="' + index + '"]';
    click(view); step(500);
    assert.ok(active(view), view);
    const next = snapshot();
    assert.ok(!next.equals(last), 'Camera did not change: ' + view);
    last = next;
  }
  step(120);
  assert.ok(!snapshot().equals(last), 'Auto rotation did not advance');
  pointer('down', 0.4, 0.5); pointer('move', 0.8, 0.7); pointer('up', 0.8, 0.7); step();
  assert.ok(!active('[data-view="3"]'), 'Drag should stop auto rotation');
  input(slider, 3000, 'input'); step();
  assert.equal(get('.rphase').textContent, 'Lockout');
  click('.play'); step(); step(100);
  assert.equal(+cue.value, 50, 'Loop and half speed');
  console.log('PASS  CPU rendering, picking, isolation, camera presets, drag, looping, speed');

  for (let i = 0; i < exercises.length; i++) {
    input('.choose', i, 'change'); step(); check(i);
    const previous = +cue.value, first = snapshot();
    step(100);
    assert.ok(+cue.value > previous, 'Playback stalled: ' + exercises[i][0]);
    const bar = get('.track span').style.transform;
    input(slider, 0, 'input'); step();
    assert.ok(!first.equals(snapshot()), 'Static pose: ' + exercises[i][0]);
    assert.notEqual(get('.track span').style.transform, bar);
    assert.equal(get('.play').getAttribute('aria-label'), 'Play');
    for (const j of [1, 2, 3]) {
      const muscle = '[data-part="' + j + '"]';
      click(muscle);
      assert.ok(active(muscle), 'Muscle control: ' + exercises[i][0]);
    }
    click('.play'); step();
  }
  click('.next'); step(); check(0);
  input(slider, 1250, 'input'); step();
  click('.prev'); step(); check(6);
  assert.equal(+cue.value, 1838, 'Paused switch should preserve relative position');
  assert.equal(get('.play').getAttribute('aria-label'), 'Play');
  click('.play'); step();
  document.hidden = true; document.fire('visibilitychange'); step();
  assert.equal(+cue.value, 1838);
  document.hidden = false; document.fire('visibilitychange'); step(); step(100);
  assert.equal(+cue.value, 1888, 'Visibility resume');
  console.log('PASS  All 7 exercises, set counts, muscle controls, scrubbing, switching, resume');
}

function lossTest() {
  const {get, step, click, gpuDraws} = load({gpu: true, reduced: true});
  assert.ok(gpuDraws() > 0 && get('.soft').hidden, 'Expected initial WebGL path');
  assert.equal(get('.play').getAttribute('aria-label'), 'Play', 'Reduced motion');
  assert.ok(get('.glscene').fire('webglcontextlost'), 'Context loss was not handled');
  step();
  assert.ok(get('.glscene').hidden && !get('.soft').hidden && get('.soft').rgba);
  const before = Buffer.from(get('.soft').rgba);
  click('.next'); step();
  assert.equal(get('.rtitle').textContent, exercises[5][0]);
  assert.ok(!before.equals(Buffer.from(get('.soft').rgba)), 'Switching failed after context loss');
  console.log('PASS  Reduced motion and simulated WebGL context loss with software recovery');
}

softwareTest();
lossTest();
