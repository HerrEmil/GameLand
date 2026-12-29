import assert from 'node:assert/strict';
import { compile, random } from './screen.mjs';
import { players } from './players.mjs';

export function play(open, id, seed, width, height, simple, seconds = 60) {
  const g = open(seed, width, height);
  const rng = random(seed ^ 0xabcdef);
  const { s } = g.view();
  let frames = 0;
  while (!s.over && frames < seconds * 60) {
    if (frames % 3 === 0) players[id]({ ...g, ...g.view(), simple, rng, n: frames / 3 });
    g.tick();
    frames++;
    assert.equal(g.saved(), s.score, id + ' persisted best, seed ' + seed + ', frame ' + frames);
  }
  return { score: s.score, frames, over: s.over, wave: s.wave, lines: s.lines };
}

if (process.argv[1] === import.meta.filename) {
  const count = Number(process.argv[2] ?? 10), start = Number(process.argv[3] ?? 1);
  assert(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(start));
  const games = process.argv.length > 4 ? process.argv.slice(4) : Object.keys(players);
  console.log('Seeds', start, 'through', start + count - 1, '· 60 seconds per attempt');
  console.log('game width simple_mean aimed_mean better tied worse aimed_at_limit');
  for (const id of games) {
    const open = compile(id);
    for (const [w, h] of [[375, 812], [1280, 800]]) {
      let a = 0, b = 0, better = 0, tied = 0, capped = 0;
      for (let i = 0; i < count; i++) {
        const simple = play(open, id, start + i, w, h, true);
        const aimed = play(open, id, start + i, w, h, false);
        a += simple.score;
        b += aimed.score;
        if (aimed.score > simple.score) better++;
        if (aimed.score === simple.score) tied++;
        if (!aimed.over) capped++;
      }
      console.log(id, w, (a / count).toFixed(1), (b / count).toFixed(1), better, tied, count - better - tied, capped);
    }
  }
}
