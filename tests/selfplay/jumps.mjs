// Sweep one extra Space press before the first Dash Run cactus. A jump is
// shorter than a second. Earlier presses would land before reaching it.
import assert from 'node:assert/strict';
import { compile } from './screen.mjs';

const open = compile('dash-run');
for (const [w, h] of [[320, 568], [375, 812], [1280, 800]]) {
  for (let seed = 1; seed <= 6; seed++) {
    function attempt(jump) {
      const g = open(seed, w, h);
      const { s } = g.view();
      g.press();
      for (let f = 0; f < 420; f++) {
        if (f === jump) g.press();
        g.tick();
        if (s.over) return f;
      }
    }
    const crash = attempt();
    assert(crash > 60, 'expected a first cactus before 7 seconds');
    let clear = 0;
    for (let f = crash - 59; f <= crash; f++) {
      if (attempt(f) === undefined) clear++;
    }
    console.log(w + 'x' + h, 'seed', seed, 'successful launch frames', clear, 'of 60');
  }
}
