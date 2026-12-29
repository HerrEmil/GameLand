import { test, expect, type Page } from "@playwright/test";

// Astro Drift (screen id `astro-drift`) — playtest. Guards the render loop, turning, thrusting
// and firing, the score for a rock, the three ships with the GAME OVER screen and restart, the
// saved best and BACK.
//
// The game is watched from outside: sentinels on the canvas context note the text, the ship and
// the rocks of each animation frame, and a small autopilot turns the ship it sees towards the
// nearest rock it sees, to shoot it or to ram it (rocks drift too slowly to wait for). The first
// test runs in real time on the browser's own frames. The second flies on Playwright's clock:
// the game still runs every frame at the normal step, but it stands still while the autopilot
// decides. Math.random is seeded so that every run meets the same rocks.
//
// Two tests leave a run halfway with BACK: a new best must be saved, and a lower score must not
// overwrite the best that is already there.

const ID = "astro-drift";
const HI_KEY = `gameland.hi.${ID}`;

type Point = { x: number; y: number };
type Frame = { n: number; texts: string[]; ship: (Point & { angle: number }) | null; rocks: Point[] };
type Control = "left" | "right" | "thrust" | "fire";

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
  w.__frame = { n: 0, texts: [], ship: null, rocks: [] };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], ship: null, rocks: [] };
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
  const stroke = proto.stroke;
  proto.stroke = function (this: CanvasRenderingContext2D, ...a: [Path2D?]) {
    // Only the ship and the rocks are outlined, each around its own origin. Something that
    // crosses the window's edge is drawn once per side; keep the copy whose centre is inside.
    if (drawing) {
      const m = this.getTransform(), { width, height } = this.canvas;
      if (m.e >= 0 && m.e < width && m.f >= 0 && m.f < height) {
        if (this.strokeStyle === "#8ff0ff") { drawing.ship = { x: m.e, y: m.f, angle: Math.atan2(m.b, m.a) }; }
        if (this.strokeStyle === "#aeb8d6") { drawing.rocks.push({ x: m.e, y: m.f }); }
      }
    }
    return stroke.apply(this, a as []);
  };
}

const look = (page: Page) => page.evaluate(() => (window as any).__frame as Frame);
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), HI_KEY);
const back = (page: Page) => page.locator(`#${ID} button`, { hasText: "BACK" });

function hud(f: Frame, label: "SCORE" | "SHIPS" | "BEST"): number {
  const text = f.texts.find((t) => t.startsWith(`${label} `));
  expect(text, `the HUD shows ${label}`).toBeDefined();
  return parseInt(text!.slice(label.length + 1), 10);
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

// One control at a time: the round buttons on the small window, the keyboard on the desktop one.
class Pilot {
  private held: Control | null = null;
  constructor(private page: Page, private touch: boolean) {}

  async hold(control: Control | null): Promise<void> {
    if (control === this.held) { return; }
    const key = { left: "ArrowLeft", right: "ArrowRight", thrust: "ArrowUp", fire: "Space" };
    const pad = { left: "◄", right: "►", thrust: "▲", fire: "●" };
    if (this.held) {
      if (this.touch) { await this.page.mouse.up(); } else { await this.page.keyboard.up(key[this.held]); }
    }
    if (control) {
      if (this.touch) {
        const box = (await this.page.locator(`#${ID} button`, { hasText: pad[control] }).boundingBox())!;
        await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await this.page.mouse.down();
      } else { await this.page.keyboard.down(key[control]); }
    }
    this.held = control;
  }

  // Turn towards the nearest rock, then hold `then`. Shots only carry about two thirds of the
  // window's short side, so a rock out of range is approached first.
  async attack(until: (f: Frame) => boolean, then: "fire" | "thrust"): Promise<Frame> {
    const { width, height } = this.page.viewportSize()!, unit = Math.min(width, height);
    const wrap = (d: number, size: number) => d - size * Math.round(d / size);
    let f = await look(this.page), before: Point | null = null;
    for (let i = 0; i < 1500 && !until(f); i++) {
      if (f.ship && f.rocks.length) {                  // a ship that just respawned blinks
        const ship = f.ship;
        const near = f.rocks
          .map((r) => ({ x: wrap(r.x - ship.x, width), y: wrap(r.y - ship.y, height) }))
          .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0];
        const distance = Math.hypot(near.x, near.y);
        const shooting = then === "fire" && distance < unit * 0.55;
        // Thrusting only adds to the drift, so steer against the part that leads past the rock.
        const drift = before && !shooting
          ? { x: wrap(ship.x - before.x, width) * 15, y: wrap(ship.y - before.y, height) * 15 } : { x: 0, y: 0 };
        const goal = { x: near.x / distance * unit * 0.4 - drift.x, y: near.y / distance * unit * 0.4 - drift.y };
        const off = Math.atan2(Math.sin(Math.atan2(goal.y, goal.x) - ship.angle), Math.cos(Math.atan2(goal.y, goal.x) - ship.angle));
        await this.hold(Math.abs(off) > 0.12 ? (off < 0 ? "left" : "right") : shooting ? "fire" : "thrust");
        before = ship;
      } else { before = null; }
      f = await play(this.page, 32);
    }
    await this.hold(null);
    return f;
  }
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
  const f = await new Pilot(page, touch).attack((now) => hud(now, "SCORE") > 0, "fire");
  const score = hud(f, "SCORE");
  expect(score, "the run scored").toBeGreaterThan(0);
  expect(Number(await stored(page)), "the score is already saved before BACK").toBeGreaterThanOrEqual(score);
  expect(hud(f, "BEST"), "the HUD includes this run").toBeGreaterThanOrEqual(score);
  expect(f.texts, "the run is still on").not.toContain("GAME OVER");
  await back(page).click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  return score;
}

for (const vp of [
  { name: "mobile 375x812", width: 375, height: 812, touch: true },
  { name: "desktop 1280x800", width: 1280, height: 800, touch: false },
]) {
  test.describe(`astro drift at ${vp.name}`, () => {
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

      await expect.poll(async () => (await look(page)).rocks.length, { message: "the first wave is drawn" }).toBe(4);
      const first = (await look(page)).rocks[0];
      await expect.poll(async () => {
        const now = (await look(page)).rocks[0];
        return Math.hypot(now.x - first.x, now.y - first.y);
      }, { message: "the rocks drift" }).toBeGreaterThan(10);

      await back(page).click();
      await expect(page.locator("#main-menu")).toHaveClass(/active/);
      await expect(page.locator(`#${ID}`)).not.toBeVisible();
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });

    test("shoots a rock, loses its ships, restarts and keeps the best", async ({ page }) => {
      await page.clock.install({ time: 0 });
      await page.addInitScript(installSentinels);
      await openMenu(page);
      await page.clock.pauseAt(60_000);
      await openGame(page);

      let f = await play(page, 100);
      expect(f.texts, "the game waits for the player").toContain("Blast the rocks");
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "SHIPS")).toBe(3);
      expect(hud(f, "BEST")).toBe(0);

      // The ship is really on the canvas: some of its light blue outline is around its centre.
      const outline = await page.evaluate(([sel, x, y]) => {
        const cv = document.querySelector(sel as string) as HTMLCanvasElement;
        const { data } = cv.getContext("2d")!.getImageData((x as number) - 40, (y as number) - 40, 80, 80);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) { if (data[i] === 143 && data[i + 1] === 240 && data[i + 2] === 255) { n++; } }
        return n;
      }, [`#${ID} canvas`, Math.round(f.ship!.x), Math.round(f.ship!.y)]);
      expect(outline, "the ship is painted where it was drawn").toBeGreaterThan(10);

      // The first shot that lands is worth 20 points and splits the big rock in two.
      const pilot = new Pilot(page, vp.touch);
      f = await pilot.attack((now) => hud(now, "SCORE") > 0, "fire");
      expect(f.texts, "the prompt goes away once playing").not.toContain("Blast the rocks");
      expect(hud(f, "SCORE"), "a big rock is worth 20 points").toBe(20);
      expect(hud(f, "SHIPS"), "the points came from a shot, not from a crash").toBe(3);
      expect(f.rocks.length, "the big rock split in two").toBe(5);

      // Ram rocks until each ship is gone.
      for (let ships = 2; ships > 0; ships--) {
        f = await pilot.attack((now) => hud(now, "SHIPS") <= ships, "thrust");
        expect(hud(f, "SHIPS"), "hitting a rock costs one ship").toBe(ships);
        expect(f.texts).not.toContain("GAME OVER");
      }
      f = await pilot.attack((now) => now.texts.includes("GAME OVER"), "thrust");
      expect(f.texts, "losing the last ship ends the run").toContain("GAME OVER");
      const score = hud(f, "SCORE");
      expect(score).toBeGreaterThan(20);
      expect(f.texts).toContain(`Score  ${score}`);
      expect(f.texts).toContain(`★ NEW BEST  ${score}`);
      expect(await stored(page), "the best is saved").toBe(String(score));

      // Play again starts a fresh run that knows the best.
      if (vp.touch) { await page.mouse.click(vp.width / 2, vp.height / 2); } else { await page.keyboard.press("Space"); }
      f = await play(page, 100);
      expect(f.texts, "the end screen is gone").not.toContain("GAME OVER");
      expect(f.texts).toContain("Blast the rocks");
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "SHIPS")).toBe(3);
      expect(hud(f, "BEST")).toBe(score);
      expect(f.rocks.length, "a fresh first wave").toBe(4);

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
