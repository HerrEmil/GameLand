# Game Land screen map

Game Land is one page with no routes. Every view is a `<div class="screen">` in `index.html`, and `carny.game.showScreen(id)` in `scripts/game.js` swaps which one is active. The URL never changes, so a screen can only be reached by clicking through from the splash screen.

Each screen's code is `scripts/screen.<id>.js`, loaded the first time the screen is shown.

```mermaid
flowchart LR
  Boot((open /)) --> Splash[splash-screen]
  Boot -.->|iOS Safari, not installed| Install[install-screen]
  Splash -->|click anywhere| Menu[main-menu]
  Menu -->|game button| Game[one of 13 games]
  Menu -->|HIGH SCORES| Scores[high-scores]
  Game -->|back button| Menu
  Scores -->|back button| Menu
```

## Reaching a screen

1. Open `/`. The page boots to `splash-screen`. On iOS Safari outside an installed app it boots to `install-screen` instead, which has no way forward.
2. Click `#splash-screen` to reach `main-menu`.
3. Click `#main-menu button[name="<id>"]`. The button's `name` is the screen id.
4. Every game and `high-scores` has one back button, `#<id> button`, which returns to `main-menu`.

The same path works from the keyboard: Tab to the splash screen's continue button, Tab along the menu, and Tab once inside a game to reach its back button. Enter and Space press the focused button. `scripts/game.js` keeps those two keys away from the games while a button has focus, because the games listen on `document` and would cancel the press. `regression-keyboard-navigation.spec.ts` walks this path for every game on the menu.

## Window sizes

The splash screen, the menu and High Scores are drawn on a board of 1024 by 748 px, centred in the window. In a window narrower than 1024 px the board takes the window's width instead: the menu becomes a grid of buttons at least 44 px tall, and High Scores puts its back button above the list. A screen taller than the window scrolls with the page. Games ignore the board and fill the window.

Each game sizes its HUD and its end-screen text from the window's width, so they fit a window as narrow as 320 px; `regression-game-text-fits.spec.ts` plays the seven games that once drew them too wide to their end screens at that width.

The page sets `width=device-width`, so a phone lays it out at its own width. A small desktop window is not a phone: it ignores that setting, so `regression-shell-layout.spec.ts` emulates real phones (`isMobile`) as well as small and large desktop windows.

## Screens

| Screen id | Menu label | What it is | Browser test |
| --- | --- | --- | --- |
| `splash-screen` | — | Title screen; any click continues, and so does its continue button | every spec passes through it |
| `install-screen` | — | "Add to Home Screen" prompt for iOS Safari | none |
| `main-menu` | — | The 13 game buttons plus HELP, HIGH SCORES, SETTINGS | `regression-dead-menu-buttons.spec.ts`, `regression-shell-layout.spec.ts` |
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
| `help-screen` | HELP (disabled) | Empty placeholder; the button is disabled | — |
| `settings-screen` | SETTINGS (disabled) | Empty placeholder; the button is disabled | — |

Three ids do not match their names: `game2` is Block Breaker, `game3` is Cave Flyer and `game4` is Tower Stack.

## Best scores

Each game keeps its best in `localStorage` under `gameland.hi.<id>`, and High Scores reads it from there. Dash Run, Sky Hopper, Star Blaster, Tetra, Missile Command, Road Cross and 2048 save a new best the moment it is set. Bear Hunt, Block Breaker, Cave Flyer, Tower Stack, Snake and Astro Drift save it when the run ends or when the player leaves with BACK. In those six, closing the tab or reloading in the middle of a run still loses that run's best.

## Evidence

`npm test` builds `dist/`, serves it on port 5052 and runs the specs in `tests/playtest/`. A local run leaves a screenshot per test in `test-results/<test>-chromium/test-finished-1.png`, a `trace.zip` beside it for a failed test, and an HTML report in `playwright-report/index.html`. Both folders are git-ignored. A change to a screen with no browser test needs a new spec, or it leaves no picture.
