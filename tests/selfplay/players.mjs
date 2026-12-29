// Inputs are evaluated every 50 ms. The simple policy ignores target positions.
const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
function steer({ hold }, direction) {
  hold('ArrowLeft', direction < 0);
  hold('ArrowRight', direction > 0);
}

export const players = {
  'bear-hunt'({ s, point, n, W, H, simple, rng }) {
    if (n % 5) return;
    if (simple) return point(W * rng(), H * rng());
    const bear = s.bears.find(b => b.alive && b.x > 0 && b.x < W && b.y > 0 && b.y < H);
    if (bear) point(bear.x, bear.y);
  },

  game2({ s, press, point, simple, W, H }) {
    if (!s.launched) press();
    if (simple) return;
    // Follow the ball a little off centre so the return reaches fresh bricks.
    const x = s.bx + Math.sin(s.score + s.bx / W) * s.pw * 0.18;
    point(Math.min(W - 1, Math.max(0, x)), H / 2, 'pointermove');
  },

  game3({ s, n, hold, simple, H }) {
    if (simple) return hold(' ', n % 6 < 3);
    const wall = s.walls.find(w => w.x + s.ww > s.px - s.r);
    const y = wall ? (wall.gt + wall.gb) / 2 : H / 2;
    hold(' ', !s.started || s.py + s.vy * 0.2 > y);
  },

  game4({ s, n, press, simple }) {
    // Drop when the sliding slab is within half an input interval of alignment.
    if (!s.started || (simple ? n % 12 === 0 :
      Math.abs(s.mv.x - s.blocks.at(-1).x) <= s.mvSpeed * 0.025 + 0.01)) press();
  },

  snake({ s, cols, rows, simple, press }) {
    if (simple) return press('ArrowRight');
    if (s.turns.length) return;
    const head = s.body[0];
    const moves = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy], i) => {
      const x = head.x + dx, y = head.y + dy;
      const blocked = x < 0 || y < 0 || x >= cols || y >= rows ||
        s.body.slice(0, -1).some(b => b.x === x && b.y === y);
      return { key: arrows[i], cost: blocked ? Infinity : Math.abs(x - s.food.x) + Math.abs(y - s.food.y) };
    });
    press(moves.sort((a, b) => a.cost - b.cost)[0].key);
  },

  'road-cross'({ s, simple, press }) {
    if (s.hop > 0) return;
    // At a safe strip, wait for a gap all the way through the next group of lanes.
    if (!simple && !s.rows[s.row].road && s.started) {
      for (let d = 1; s.rows[s.row + d].road; d++) {
        const { per, phase, off, dir, spd, car } = s.rows[s.row + d].lane;
        const x = s.col + 0.5 - phase - off - dir * spd * s.spd * d * 0.1;
        if (Math.abs(x - Math.round(x / per) * per) < car / 2 + 0.3 + spd * s.spd * 0.05) return;
      }
    }
    press('ArrowUp');
  },

  'dash-run'({ s, press, hold, n, simple, runX, obsW }) {
    if (!s.started || simple) {
      if (n % 20 === 0) press();
      return;
    }
    const next = s.obs[0];
    hold('ArrowDown', !!next?.air && s.onGround);
    if (!next || next.air || !s.onGround) return;
    // Centre the jump apex over the cactus.
    const eta = (next.x + obsW(next) / 2 - runX) / s.speed;
    if (eta > 0 && eta < 0.44) press();
  },

  'sky-hopper'(g) {
    const { s, press, simple, W, grav, hopR } = g;
    if (!s.started) press();
    if (simple) return;
    // Highest platform reachable by this bounce, wrapping at either edge.
    const apex = s.y + hopR() - Math.min(0, s.vy) ** 2 / (2 * grav());
    const target = s.plats.filter(p => !p.dead && p.y >= apex).sort((a, b) => a.y - b.y)[0];
    if (!target) return;
    let dx = target.x - s.x - s.vx * 0.06;
    dx -= Math.round(dx / W) * W;
    steer(g, Math.abs(dx) < target.w / 5 ? 0 : dx);
  },

  'tile-2048'({ s, press, simple, rng }) {
    if (s.anim) return;
    if (simple) return press(arrows[Math.floor(rng() * 4)]);
    // Prefer a merge toward the bottom left. Only try another direction if
    // the screen rejected the first one (a slide leaves the grid unchanged).
    const horizontal = s.grid.some(row => row.some((v, i) => v && v === row[i + 1]));
    for (const i of horizontal ? [0, 3, 1, 2] : [3, 0, 1, 2]) {
      press(arrows[i]);
      if (s.anim) break;
    }
  },

  'star-blaster'(g) {
    const { s, press, simple, enemyX, enemyY, marchSpeed, shipY, W, H } = g;
    if (!s.started) press();
    if (simple) return;
    // Clear the edge column first to give the formation more room to march.
    const col = Math.min(...s.alive.map((alive, i) => alive ? i % 8 : Infinity));
    const row = s.alive.findLastIndex((alive, i) => alive && i % 8 === col) >> 3;
    const flight = (shipY() - enemyY(row)) / (1.35 * H);
    let dx = enemyX(col) + s.dirX * marchSpeed() * flight - s.sx - 0.05 * s.vx;
    const bomb = s.bombs.find(b => b.y > H * 0.75 && Math.abs(b.x - s.sx) < W * 0.06);
    if (bomb) dx = s.sx < W / 2 ? 1 : -1;
    steer(g, Math.abs(dx) < W * 0.02 ? 0 : dx);
  },

  tetra({ s, press, simple, n, SHAPES, collides }) {
    if (n % 6) return;
    if (!simple) {
      // Find a low landing with solid support underneath the piece.
      let best = Infinity, rotation = 0, column = s.x;
      for (const [r, cells] of SHAPES[s.p].entries()) {
        for (let x = -2; x < 10; x++) {
          let y = s.y;
          if (collides(s.p, r, x, y)) continue;
          while (!collides(s.p, r, x, y + 1)) y++;
          let cost = 0;
          for (const [dy, dx] of cells) {
            cost -= y + dy;
            if (cells.some(([a, b]) => a === dy + 1 && b === dx)) continue;
            for (let i = y + dy + 1; i < 20 && !s.grid[i][x + dx]; i++) cost += 10;
          }
          if (cost < best) { best = cost; rotation = r; column = x; }
        }
      }
      for (let i = 0; i < rotation; i++) press('ArrowUp');
      const delta = column - s.x;
      for (let i = 0; i < Math.abs(delta); i++) press(delta > 0 ? 'ArrowRight' : 'ArrowLeft');
    }
    press();
  },

  'missile-command'({ s, point, n, W, H, simple, rng }) {
    if (n % 10 || !s.ammo) return;
    if (simple) return point(W * rng(), H * rng() * 0.8);
    if (!s.started) return point(W / 2, H * 0.4);
    const target = s.missiles.filter(m => m.y > 0.18).sort((a, b) => b.y - a.y)[0];
    if (target) point(W * (target.x + 0.4 * target.vx), H * (target.y + 0.4 * target.vy));
  },

  'astro-drift'(g) {
    const { s, hold, simple, W, H } = g;
    hold(' ', true);
    if (simple || !s.rocks.length) return;
    const ship = s.ship;
    const distance = r => Math.hypot(r.x - ship.x, r.y - ship.y);
    const rock = [...s.rocks].sort((a, b) => distance(a) - distance(b))[0];
    const t = Math.min(0.7, distance(rock) / Math.min(W, H));
    const angle = Math.atan2(rock.y + rock.vy * t - ship.y, rock.x + rock.vx * t - ship.x) - ship.ang;
    const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
    steer(g, Math.abs(turn) < 0.09 ? 0 : turn);
    hold('ArrowUp', distance(rock) > Math.min(W, H) * 0.7);
  },
};
