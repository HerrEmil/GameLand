# Replaying the games

The quick checks run before Playwright in `npm test`. The longer comparisons are local and optional. Use Node 22 or newer and run from the project root.

| npm script | What it checks |
| --- | --- |
| `test:selfplay` | Each game has a player, scores and saves in a repeatable opening. Regression cases cover phone jumps and rotation during play. |
| `selfplay` | Ten seeds per game by default, two players per seed, at 375×812 and 1280×800. |
| `test:playtest` | The existing browser suite on the built site. |

The arguments to `selfplay` are the seed count, first seed and optional screen ids. For example, from a checkout of this repository, the following replays the comparison for Dash Run and Cave Flyer.

```sh
cd "$(git rev-parse --show-toplevel)" && npm run selfplay -- 20 1 dash-run game3
```

The two means are the scores of the simple and aimed players. Better, tied and worse count paired final scores from the aimed player's perspective. The last column counts aimed attempts still in progress at the 60-second limit. Compare the same game and viewport across commits. A high score at the limit is a lower bound. On a fixed layout such as Tower Stack or Road Cross, different seeds can produce identical attempts.

## What the players see

`screen.mjs` loads trusted local game scripts and the shared best-score code. It exposes the screen state in memory, stubs the DOM, graphics, audio and storage, and advances the real animation callback at 60 Hz. The players inspect exact positions and velocities and send keys or pointer events to the registered game handlers every three frames. The games run their own collisions, scoring and drawing code. Each attempt starts with empty storage. Player randomness is separate from the game's seeded random stream. The same seed gives both players the same start, though their actions can change later random draws.

| Game | Simple player | Aimed player |
| --- | --- | --- |
| Bear Hunt | Fire randomly | Tap a visible bear |
| Block Breaker | Launch from the middle | Return the ball slightly off centre |
| Cave Flyer | Pulse thrust | Steer toward the next gap |
| Tower Stack | Drop on a fixed beat | Align with the top slab |
| Snake | Go straight | Choose an open step toward the fruit |
| Road Cross | Hop forward | Wait for a gap across consecutive lanes |
| Dash Run | Jump every second | Time jumps and duck under birds |
| Sky Hopper | Bounce in place | Steer toward the highest reachable platform |
| 2048 | Random directions | Prefer horizontal merges and the bottom left |
| Star Blaster | Stay centred | Lead the edge column and dodge low bombs |
| Tetra | Drop down the middle | Prefer low placements with support |
| Missile Command | Tap random points | Lead the lowest incoming warhead |
| Astro Drift | Fire continuously | Turn and fire toward the nearest rock |

These are comparisons of input strategies. They do not measure human skill, visual clarity or input latency. Playwright covers the real canvas and shell. When adding a game, add a player keyed by its menu id in `players.mjs` and expose any extra geometry it needs in `screen.mjs`.

## Dash Run timing

```sh
cd "$(git rev-parse --show-toplevel)" && node tests/selfplay/jumps.mjs
```

This replays one jump at every frame in the second ending with the first collision, for six seeds and three sizes. A successful launch survives through seven seconds. Before the portrait sizing fix, all six seeds at 375×812 had zero successful launch frames. Using the shorter screen side for sprite size makes the jump possible without changing the speed or scoring curve.
