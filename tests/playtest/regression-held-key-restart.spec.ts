import { test, expect, type Page } from "@playwright/test";

// Regression: a key still held when a run ended started the next run at once.
//
// A held key repeats. Astro Drift, Bear Hunt, Snake and 2048 took every keydown on the end
// screen as "play again", repeats included, so a player holding the fire key or an arrow when
// the last ship, the clock, the wall or the last free cell ended the run never saw the end
// screen: the score and the NEW BEST line were replaced by a fresh run within a repeat or two.
// Holding fire is how Astro Drift is played, so there it happened on most runs. The other nine
// games already ignored repeats for their restart keys.
//
// Fix: on the end screen these four ignore a repeated keydown. A fresh press still restarts,
// and Bear Hunt keeps its rapid fire from a held Space during the round.
//
// Each test holds a key down until the run is over, sends one more keydown for the key that is
// still down (Playwright marks it as a repeat, as the browser does) and reads the canvas text
// through a fillText sentinel. The games run on Playwright's clock with a seeded Math.random.
// Proven to fail before the fix in all four games and to pass after it.

type Frame = { n: number; texts: string[] };

function installSentinels(): void {
  const w = window as any;
  let seed = 20261226;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let drawing: any = null;
  w.__frame = { n: 0, texts: [] };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [] };
    cb(ts);
    if (drawing.texts.length) { w.__frame = drawing; }
    drawing = null;
  });

  const fillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number, number?]) {
    drawing?.texts.push(String(text));
    return fillText.call(this, text, ...rest);
  };
}

// Let the game run for `ms` on the test clock and return the text of the last frame it drew.
// The clock jumps a frame at a time, 30 frames to the second: a game steps as far in one such
// frame as in two of the browser's, and Bear Hunt's 45-second round takes a third of the time.
async function play(page: Page, ms: number): Promise<string[]> {
  for (let t = 0; t < ms; t += 33) { await page.clock.fastForward(33); }
  return page.evaluate(() => ((window as any).__frame as Frame).texts);
}

// Each game: the title of its end screen, and a way to end a run with a key still held down.
// `end` returns that key.
const GAMES: { id: string; over: string; end: (page: Page) => Promise<string> }[] = [
  {
    // Fly straight ahead with the fire key down until the rocks have taken all three ships.
    id: "astro-drift", over: "GAME OVER",
    end: async (page) => {
      await page.keyboard.down("Space");
      await page.keyboard.down("ArrowUp");
      for (let i = 0; i < 600 && !(await play(page, 500)).includes("GAME OVER"); i++) { /* keep flying */ }
      await page.keyboard.up("ArrowUp");
      return "Space";
    },
  },
  {
    // Hold fire through the 45-second round.
    id: "bear-hunt", over: "TIME!",
    end: async (page) => {
      await page.keyboard.down("Space");
      for (let i = 0; i < 60 && !(await play(page, 1000)).includes("TIME!"); i++) { /* wait for the clock */ }
      return "Space";
    },
  },
  {
    // Hold the arrow that starts the snake until it meets the wall.
    id: "snake", over: "GAME OVER",
    end: async (page) => {
      await page.keyboard.down("ArrowRight");
      for (let i = 0; i < 40 && !(await play(page, 250)).includes("GAME OVER"); i++) { /* slither on */ }
      return "ArrowRight";
    },
  },
  {
    // Slide round and round until no move is left, and keep the last arrow down.
    id: "tile-2048", over: "Game Over",
    end: async (page) => {
      const keys = ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"];
      for (let i = 0; i < 4000; i++) {
        const key = keys[i % 4];
        await page.keyboard.down(key);
        if ((await play(page, 150)).includes("Game Over")) { return key; }
        await page.keyboard.up(key);
      }
      return "";
    },
  },
];

for (const g of GAMES) {
  test(`${g.id} keeps its end screen while a key is still held`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.clock.install({ time: 0 });
    await page.addInitScript(installSentinels);
    await page.goto("/");
    await expect(page.locator("#splash-screen")).toHaveClass(/active/);
    await page.locator("#splash-screen").click();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);
    await page.clock.pauseAt(60_000);
    await page.locator(`#main-menu button[name="${g.id}"]`).click();
    await expect(page.locator(`#${g.id}`)).toHaveClass(/active/);
    expect(await play(page, 100), "a run is on").not.toContain(g.over);

    const key = await g.end(page);
    expect(await play(page, 50), "the run ended with the key still down").toContain(g.over);

    // The key is still down, so the keyboard repeats it.
    for (let i = 0; i < 3; i++) { await page.keyboard.down(key); }
    expect(await play(page, 200), "a repeating key leaves the end screen up").toContain(g.over);

    // Letting go and pressing again is a real "play again".
    await page.keyboard.up(key);
    await page.keyboard.press(key);
    expect(await play(page, 200), "a fresh press starts the next run").not.toContain(g.over);

    expect(errors, "no console error or unhandled throw").toEqual([]);
  });
}
