// Run the repository's own screen, including setup, input, rAF, draw calls and saves.
// Only the in-memory copy exposes a view of its closure. No test hooks ship.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

export const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const core = read('scripts/game.js').split('// Boot.')[0];
const extras = {
  snake: 'cols, rows',
  tetra: 'SHAPES, collides',
  'dash-run': 'runX, obsW',
  'sky-hopper': 'hopR, grav',
  'star-blaster': 'enemyX, enemyY, marchSpeed, shipY',
};

export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const noop = () => {};
function element() {
  const events = {};
  return {
    addEventListener(type, fn) { (events[type] ??= []).push(fn); },
    emit(type, e) { for (const fn of events[type] ?? []) fn({ preventDefault: noop, ...e }); },
    style: {}, classList: { contains: () => true }, appendChild: noop, setAttribute: noop,
  };
}

function context() {
  const gradient = () => ({ addColorStop: noop });
  const ctx = { createLinearGradient: gradient, createRadialGradient: gradient, measureText: () => ({ width: 0 }) };
  const names = 'arc arcTo beginPath closePath ellipse fill fillRect fillText lineTo moveTo restore rotate roundRect save scale setLineDash stroke strokeRect translate';
  for (const name of names.split(' ')) ctx[name] = noop;
  return ctx;
}

export function compile(id, source = read('scripts/screen.' + id + '.js')) {
  const script = source.replace('return { run: run };',
    'return { run, view: () => ({ s, W, H, ' + (extras[id] ?? '') + ' }) };');
  assert.notEqual(script, source, 'cannot observe ' + id);
  const load = new Function('window', 'document', 'Math', 'localStorage', 'requestAnimationFrame',
    'var carny;\n' + core.replace('window.carny =', 'carny = window.carny =') + '\n' + script);
  return function open(seed, width, height) {
    const window = { ...element(), innerWidth: width, innerHeight: height, AudioContext: function () {} };
    const canvas = {
      ...element(), getContext: context,
      getBoundingClientRect: () => ({ top: 0, left: 0, width: canvas.width, height: canvas.height }),
    };
    const document = {
      ...element(), getElementById: element, createElement: tag => tag === 'canvas' ? canvas : element(),
    };
    const store = new Map();
    const localStorage = { getItem: key => store.get(key), setItem: (key, n) => store.set(key, String(n)) };
    const math = Object.create(Math);
    math.random = random(seed);
    let next, frame = 0;
    load(window, document, math, localStorage, fn => { next = fn; return 1; });
    const screen = window.carny.screens[id];
    screen.run();
    function tick() {
      const current = next;
      next = null;
      current(1000 + frame++ * 1000 / 60);
    }
    tick(); // First frame sets the time origin.
    const held = new Set();
    function hold(key, pressed) {
      if (held.has(key) === pressed) return;
      if (pressed) held.add(key);
      else held.delete(key);
      document.emit(pressed ? 'keydown' : 'keyup', { key });
    }
    return {
      view: screen.view, tick, hold,
      blur() { held.clear(); window.emit('blur'); },
      saved: () => Number(store.get('gameland.hi.' + id) ?? 0),
      press(key = ' ') { hold(key, true); hold(key, false); },
      point(x, y, type = 'pointerdown') {
        canvas.emit(type, { clientX: x, clientY: y });
        if (type === 'pointerdown') canvas.emit('pointerup', { clientX: x, clientY: y });
      },
      resize(w, h) {
        window.innerWidth = w;
        window.innerHeight = h;
        window.emit('resize');
      },
    };
  };
}
