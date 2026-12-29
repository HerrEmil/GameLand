import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, read } from './screen.mjs';
import { players } from './players.mjs';
import { play } from './run.mjs';

const menu = read('index.html').split('id="games-menu"')[1].split('</ul>')[0];
const ids = [...menu.matchAll(/name="([^"]+)"/g)].map(m => m[1]);

test('every game on the menu has a player', () => {
  assert.deepEqual(Object.keys(players).sort(), ids.sort());
});

for (const id of ids) {
  test(id + ' scores and saves with repeatable inputs', () => {
    const open = compile(id);
    const attempt = () => play(open, id, 1, 375, 812, false, 12);
    const result = attempt();
    assert(result.score > 0);
    assert.deepEqual(attempt(), result);
  });
}

for (const [width, height] of [[320, 568], [375, 812], [1280, 800]]) {
  test('Dash Run can clear the first tall cactus at ' + width, () => {
    const open = compile('dash-run');
    const g = open(5, width, height);
    g.press();
    for (let frame = 0; frame < 420; frame++) {
      const { s, runX, obsW } = g.view();
      const cactus = s.obs[0];
      if (cactus && s.onGround && cactus.x > runX &&
          cactus.x + obsW(cactus) / 2 - runX < s.speed * 0.41) g.press();
      g.tick();
      assert(!s.over, 'hit the first cactus on frame ' + frame);
    }
    assert(g.saved() > 70);
  });
}

function rotate(id, frames, width = 375, height = 812, seed = 1) {
  const g = compile(id)(seed, width, height);
  const { s } = g.view();
  for (let f = 0; f < frames; f++) {
    if (f % 3 === 0 && id !== 'bear-hunt') players[id]({ ...g, ...g.view(), n: f / 3 });
    g.tick();
  }
  assert(!s.over);
  const before = structuredClone(s);
  g.resize(height, width);
  const resized = structuredClone(s);
  g.tick();
  assert(!s.over, 'rotation ended the run');
  assert.equal(s.lives, before.lives, 'rotation cost a life');
  assert.equal(g.saved(), s.score);
  return { s, before, resized };
}

test('Block Breaker keeps the ball in play on rotation', () => {
  assert(rotate('game2', 30).s.launched);
});
test('Cave Flyer keeps the pod and the approaching wall in view', () => {
  const { s } = rotate('game3', 144);
  assert(s.score && s.walls.some(w => w.gt < w.gb && w.gb < 375 && w.x > s.px));
});
test('Star Blaster keeps the formation above the ship', () => {
  for (const frame of [144, 438, 989]) assert(rotate('star-blaster', frame).s.score);
});
test('Star Blaster leaves the incoming bomb above the ship on rotation', () => {
  rotate('star-blaster', 134, 375, 812, 3);
});
test('Sky Hopper keeps the same altitude and best after rotation', () => {
  for (const [w, h] of [[375, 812], [812, 375]]) {
    const { s, before } = rotate('sky-hopper', 144, w, h);
    assert(Math.abs(s.score - before.score) <= 3);
    rotate('sky-hopper', 12, w, h);
  }
});
test('Dash Run keeps the runner airborne mid-jump', () => {
  assert(!rotate('dash-run', 30).s.onGround);
});
test('Road Cross keeps the frog on its path mid-hop', () => {
  assert(rotate('road-cross', 141).before.hop > 0);
});
test('Astro Drift keeps the ship clear of rocks when the screen narrows', () => {
  const { before, resized } = rotate('astro-drift', 121, 812, 375);
  const old = [before.ship, ...before.rocks, ...before.bul];
  const next = [resized.ship, ...resized.rocks, ...resized.bul];
  assert.equal(next.length, old.length);
  for (const [i, body] of next.entries()) {
    assert(Math.abs(body.x / 375 - old[i].x / 812) < 1e-9);
    assert(Math.abs(body.y / 812 - old[i].y / 375) < 1e-9);
  }
});
test('Bear Hunt keeps the active targets in reach', () => {
  const { s } = rotate('bear-hunt', 397);
  assert(s.bears.length && s.bears.every(b => b.y < 375));
});

test('Sky Hopper earns exactly the same score on the next frame after rotation', () => {
  const g = compile('sky-hopper')(1, 375, 812);
  g.press();
  for (let i = 0; i < 21; i++) g.tick();
  assert.equal(rotate('sky-hopper', 20).s.score, g.saved());
});
test('Cave Flyer must clear the trailing edge before scoring', () => {
  assert.equal(rotate('game3', 134).s.score, 0);
});
test('Block Breaker can grow from a short landscape window with a missed ball', () => {
  const g = compile('game2')(1, 812, 236);
  const { s } = g.view();
  g.press();
  for (let i = 0; i < 1600 && s.by < s.py; i++) g.tick();
  assert(s.by >= s.py);
  g.resize(375, 812);
  assert(Number.isFinite(s.by));
});

// Switching away while playing can send keyup to a different window.
for (const [id, key] of Object.entries({
  game2: 'ArrowLeft', game3: ' ', 'dash-run': 'ArrowDown', 'sky-hopper': 'd',
  'star-blaster': 'a', 'missile-command': 'ArrowRight', 'astro-drift': 'ArrowUp',
})) {
  test(id + ' releases held controls when the window loses focus', () => {
    const open = compile(id);
    function run(release) {
      const g = open(1, 375, 812);
      if (id === 'dash-run') g.press();
      g.hold(key, true);
      g.tick();
      release(g);
      for (let frame = 0; frame < 10; frame++) g.tick();
      return g.view().s;
    }
    const released = run(g => g.hold(key, false));
    assert.notDeepEqual(run(() => {}), released);
    assert.deepEqual(run(g => g.blur()), released);
  });
}
