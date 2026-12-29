import { test, expect, type Page } from "@playwright/test";

// Bear Hunt (screen id `bear-hunt`) — playtest. Guards the render loop, aiming and firing,
// the score, the 45 s round with its TIME! screen and restart, the saved best and BACK.
//
// The game is watched from outside: sentinels on the canvas context note the text and the
// bears of each animation frame, so the test reads the HUD like a player and shoots at a bear
// where it was drawn. The first test runs in real time on the browser's own frames. The second
// plays a whole round on Playwright's clock: the game still runs every frame at the normal step,
// only the waiting is skipped, and nothing moves between seeing a bear and firing at it.
// Math.random is seeded so that every run meets the same bears.
//
// Two tests leave a run halfway with BACK: a new best must be saved, and a lower score must not
// overwrite the best that is already there.

const ID = "bear-hunt";
const HI_KEY = `gameland.hi.${ID}`;

type Bear = { x: number; y: number; r: number };
type Frame = { n: number; texts: string[]; bears: Bear[]; aim: { x: number; y: number } | null };

function installSentinels(): void {
  const w = window as any;
  let seed = 20260717;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let drawing: any = null;
  w.__frame = { n: 0, texts: [], bears: [], aim: null };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], bears: [], aim: null };
    cb(ts);
    if (drawing.texts.length) { w.__frame = drawing; }
    drawing = null;
  });

  const proto = CanvasRenderingContext2D.prototype;
  const fillText = proto.fillText;
  proto.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number, number?]) {
    drawing?.texts.push(String(text));
    return fillText.call(this, text, ...rest);
  };
  const arc = proto.arc;
  proto.arc = function (this: CanvasRenderingContext2D, ...a: [number, number, number, number, number, boolean?]) {
    const [x, y, r] = a;
    // A bear's head is the one circle drawn at its own origin; a shot bear fades out.
    if (drawing && x === 0 && y === 0 && this.globalAlpha === 1) {
      const m = this.getTransform();
      drawing.bears.push({ x: m.e, y: m.f, r });
    } else if (drawing && r === 22) { drawing.aim = { x, y }; }
    return arc.apply(this, a);
  };
}

const look = (page: Page) => page.evaluate(() => (window as any).__frame as Frame);
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), HI_KEY);
const back = (page: Page) => page.locator(`#${ID} button`, { hasText: "BACK" });

function hud(f: Frame, label: "SCORE" | "BEST"): number {
  const text = f.texts.find((t) => t.startsWith(`${label} `));
  expect(text, `the HUD shows ${label}`).toBeDefined();
  return Number(text!.slice(label.length + 1));
}

function secondsLeft(f: Frame): number {
  return Number(f.texts.find((t) => /^\d+s$/.test(t))?.slice(0, -1) ?? NaN);
}

async function openMenu(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
}

async function openGame(page: Page): Promise<void> {
  await page.locator(`#main-menu button[name="${ID}"]`).click();
  await expect(page.locator(`#${ID}`)).toHaveClass(/active/);
}

// Let the game run for `ms` on the test clock and return the last frame it drew.
async function play(page: Page, ms: number): Promise<Frame> {
  await page.clock.runFor(ms);
  return look(page);
}

async function shoot(page: Page, touch: boolean): Promise<void> {
  const width = page.viewportSize()!.width;
  for (let i = 0; i < 150; i++) {
    const f = await play(page, 100);
    for (const b of f.bears) {
      if (b.x < b.r || b.x > width - b.r) { continue; }
      if (touch) { await page.mouse.click(b.x, b.y); return; }
      // The arrow keys move the crosshair in steps of 42 px: take a bear those steps can reach.
      const dx = Math.round((b.x - f.aim!.x) / 42), dy = Math.round((b.y - f.aim!.y) / 42);
      const x = f.aim!.x + dx * 42, y = f.aim!.y + dy * 42;
      if (x < 0 || x > width || Math.hypot(b.x - x, b.y - y) > b.r) { continue; }
      for (let k = 0; k < Math.abs(dx); k++) { await page.keyboard.press(dx < 0 ? "ArrowLeft" : "ArrowRight"); }
      for (let k = 0; k < Math.abs(dy); k++) { await page.keyboard.press(dy < 0 ? "ArrowUp" : "ArrowDown"); }
      await page.keyboard.press("Space");
      return;
    }
  }
  throw new Error("no bear came within reach in 15 s of play");
}

// Open the game on the test clock, with `best` already saved if it is given.
async function openOnClock(page: Page, best?: number): Promise<void> {
  await page.clock.install({ time: 0 });
  await page.addInitScript(installSentinels);
  await openMenu(page);
  if (best !== undefined) { await page.evaluate(([k, v]) => localStorage.setItem(k, v), [HI_KEY, String(best)]); }
  await page.clock.pauseAt(60_000);
  await openGame(page);
  expect(hud(await play(page, 100), "BEST")).toBe(best ?? 0);
}

// Score, then leave with BACK while the run is still on. Returns the score the HUD showed.
async function scoreAndLeave(page: Page, touch: boolean): Promise<number> {
  await shoot(page, touch);
  const f = await play(page, 32);
  const score = hud(f, "SCORE");
  expect(score, "the run scored").toBeGreaterThan(0);
  expect(Number(await stored(page)), "the score is already saved before BACK").toBeGreaterThanOrEqual(score);
  expect(hud(f, "BEST"), "the HUD includes this run").toBeGreaterThanOrEqual(score);
  expect(f.texts, "the run is still on").not.toContain("TIME!");
  await back(page).click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  return score;
}

for (const vp of [
  { name: "mobile 375x812", width: 375, height: 812, touch: true },
  { name: "desktop 1280x800", width: 1280, height: 800, touch: false },
]) {
  test.describe(`bear hunt at ${vp.name}`, () => {
    let errors: string[];

    test.beforeEach(async ({ page }) => {
      errors = [];
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    test("opens, keeps drawing and goes back to the menu", async ({ page }) => {
      await page.addInitScript(installSentinels);
      await openMenu(page);
      await openGame(page);

      const box = await page.locator(`#${ID} canvas`).boundingBox();
      expect(box, "the canvas fills the window").toEqual({ x: 0, y: 0, width: vp.width, height: vp.height });

      await expect.poll(async () => secondsLeft(await look(page)), { message: "the round clock counts down" }).toBeLessThanOrEqual(43);

      await back(page).click();
      await expect(page.locator("#main-menu")).toHaveClass(/active/);
      await expect(page.locator(`#${ID}`)).not.toBeVisible();
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });

    test("scores hits, ends the round, restarts and keeps the best", async ({ page }) => {
      await page.clock.install({ time: 0 });
      await page.addInitScript(installSentinels);
      await openMenu(page);
      await page.clock.pauseAt(60_000);
      await openGame(page);

      let f = await play(page, 100);
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "BEST")).toBe(0);
      expect(secondsLeft(f)).toBe(45);

      // A bear walks in, and it is really on the canvas: its nose is dark brown.
      for (let i = 0; i < 50 && !f.bears.some((b) => b.x > b.r && b.x < vp.width - b.r); i++) { f = await play(page, 100); }
      const seen = f.bears.find((b) => b.x > b.r && b.x < vp.width - b.r);
      expect(seen, "a bear walks into view").toBeDefined();
      const nose = await page.evaluate(([sel, x, y]) => {
        const cv = document.querySelector(sel as string) as HTMLCanvasElement;
        return Array.from(cv.getContext("2d")!.getImageData(x as number, y as number, 1, 1).data);
      }, [`#${ID} canvas`, Math.round(seen!.x), Math.round(seen!.y + seen!.r * 0.14)]);
      expect(nose, "the bear is painted where it was drawn").toEqual([34, 24, 18, 255]);

      // Three hits in a row: each one adds exactly the points that pop up over the bear.
      let score = 0;
      for (let hit = 1; hit <= 3; hit++) {
        await shoot(page, vp.touch);
        f = await play(page, 32);
        const points = Number(f.texts.filter((t) => /^\+\d+$/.test(t)).at(-1) ?? NaN);
        expect(points, `hit ${hit} pops up its points`).toBeGreaterThan(0);
        score += points;
        expect(hud(f, "SCORE"), `hit ${hit} adds its points`).toBe(score);
      }
      expect(f.texts.some((t) => t.startsWith("COMBO 3")), "three hits in a row show a combo").toBe(true);

      // A shot into the empty grass scores nothing and drops the combo.
      await page.mouse.click(vp.width - 30, vp.height - 30);
      f = await play(page, 32);
      expect(hud(f, "SCORE"), "a miss scores nothing").toBe(score);
      expect(f.texts.some((t) => t.startsWith("COMBO")), "a miss drops the combo").toBe(false);

      // The round lasts 45 s, then shows the score as a new best and saves it.
      f = await play(page, secondsLeft(f) * 1000 - 1500);
      expect(f.texts, "the round is still on just before 45 s").not.toContain("TIME!");
      f = await play(page, 2000);
      expect(f.texts, "the round ends at 45 s").toContain("TIME!");
      expect(f.texts).toContain(`Score  ${score}`);
      expect(f.texts).toContain(`★ NEW BEST  ${score}`);
      expect(await stored(page), "the best is saved").toBe(String(score));

      // Play again starts a fresh round that knows the best.
      if (vp.touch) { await page.mouse.click(vp.width / 2, vp.height / 2); } else { await page.keyboard.press("Space"); }
      f = await play(page, 100);
      expect(f.texts, "the end screen is gone").not.toContain("TIME!");
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "BEST")).toBe(score);
      expect(secondsLeft(f)).toBe(45);

      // The best survives a reload, in storage and on screen.
      await page.reload();
      expect(await stored(page), "the best survives a reload").toBe(String(score));
      await openMenu(page);
      await openGame(page);
      expect(hud(await play(page, 100), "BEST"), "the game shows the saved best after a reload").toBe(score);
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });

    test("leaving with BACK mid-run keeps a new best", async ({ page }) => {
      await openOnClock(page);
      expect(await stored(page), "nothing is saved yet").toBeNull();
      const score = await scoreAndLeave(page, vp.touch);
      expect(await stored(page), "the new best is saved when leaving mid-run").toBe(String(score));

      await openGame(page);
      expect(hud(await play(page, 100), "BEST"), "the game shows the new best on the next visit").toBe(score);
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });

    test("leaving with BACK mid-run does not lower the best", async ({ page }) => {
      await openOnClock(page, 999999);
      await scoreAndLeave(page, vp.touch);
      expect(await stored(page), "a lower score does not touch the best").toBe("999999");
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });
  });
}
