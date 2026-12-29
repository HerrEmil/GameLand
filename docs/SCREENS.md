# Game Land screen map

Game Land opens directly to 13 arcade games and local high scores. Each view is a `<div class="screen">` in `index.html`. The deferred core script in `scripts/game.js` activates the menu without fetching the manifest or any screen scripts. On the first selection, `carny.game.showScreen(id)` loads `scripts/screen.<id>.js` and switches views without changing the URL.

```mermaid
flowchart LR
  Boot((open /)) --> Menu[main-menu]
  Menu -->|game button| Game[one of 13 games]
  Menu -->|HIGH SCORES| Scores[high-scores]
  Game -->|back button| Menu
  Scores -->|back button| Menu
```

## Reaching a screen

1. Open `/` in a browser tab or from an iOS home-screen shortcut.
2. Choose a game or High Scores. The button's `name` is the screen id.
3. Use BACK to return to the menu. Focus returns to the same button.

Tab through the choices and press Enter or Space to open one. Inside a game, Tab once to reach BACK. The shell keeps Enter and Space away from the games while a button has focus because the games listen on `document` and would cancel the press. `regression-keyboard-navigation.spec.ts` walks this path for every game.

## Window sizes

The menu and High Scores are drawn on a board of 1024 by 748 px, centred in the window. In a window narrower than 1024 px the board takes the window's width. Menu buttons wrap and stay at least 44 px tall. Below 780 px, High Scores puts its back button above the list. A screen taller than the window scrolls with the page. Games ignore the board and fill the window.

Each game sizes its HUD and its end-screen text from the window's width, so they fit a window as narrow as 320 px; `regression-game-text-fits.spec.ts` plays the seven games that once drew them too wide to their end screens at that width.

The page sets `width=device-width`, so a phone lays it out at its own width. A small desktop window is not a phone: it ignores that setting, so `regression-shell-layout.spec.ts` emulates real phones (`isMobile`) as well as small and large desktop windows.

## Screens

| Screen id | Menu label | What it is | Browser test |
| --- | --- | --- | --- |
| `main-menu` | — | The 13 game buttons and HIGH SCORES | `regression-dead-menu-buttons.spec.ts`, `regression-shell-layout.spec.ts` |
| `bear-hunt` | BEAR HUNT | Bear Hunt | `game.bear-hunt.spec.ts` |
| `game2` | BLOCK BREAKER | Paddle-and-ball brick game | `game.game2.spec.ts` |
| `game3` | CAVE FLYER | Hold-to-thrust jetpack through cave gaps | `game.game3.spec.ts` |
| `game4` | TOWER STACK | One-button slab stacker | `game.game4.spec.ts` |
| `snake` | SNAKE | Snake | `game.snake.spec.ts` |
| `road-cross` | ROAD CROSS | Road Cross | `game.road-cross.spec.ts` |
| `dash-run` | DASH RUN | Dash Run | `game.dash-run.spec.ts` |
| `sky-hopper` | SKY HOPPER | Sky Hopper | `game.sky-hopper.spec.ts` |
| `tile-2048` | 2048 | 2048 | `game.tile-2048.spec.ts` |
| `star-blaster` | STAR BLASTER | Star Blaster | `game.star-blaster.spec.ts` |
| `tetra` | TETRA | Tetra | `game.tetra.spec.ts` |
| `missile-command` | MISSILE COMMAND | Missile Command | `game.missile-command.spec.ts` |
| `astro-drift` | ASTRO DRIFT | Astro Drift | `game.astro-drift.spec.ts` |
| `high-scores` | HIGH SCORES | Best score per game, read from `localStorage` (`gameland.hi.<id>`) | `regression-shell-layout.spec.ts`, `regression-best-score-saved.spec.ts` |

Three ids do not match their names: `game2` is Block Breaker, `game3` is Cave Flyer and `game4` is Tower Stack.

## Best scores

Each game saves a new best in `localStorage` under `gameland.hi.<id>` as soon as the player earns it. High Scores reads it from there, including after a mid-run reload.

## Evidence

`npm test` runs the [seeded gameplay checks](../tests/selfplay/README.md), then builds `dist/`, serves it on port 5052 and runs the specs in `tests/playtest/`. A local run leaves a screenshot per test in `test-results/<test>-chromium/test-finished-1.png`, a `trace.zip` beside it for a failed test, and an HTML report in `playwright-report/index.html`. Both folders are git-ignored. A change to a screen with no browser test needs a new spec, or it leaves no picture.
