import { test, expect, type Page } from "@playwright/test";

// Cave Flyer (screen id `game3`) — playtest. Guards the render loop, hold-to-thrust, a point
// per wall passed, the CRASHED screen and restart, the saved best and BACK.
//
// The game is watched from outside: sentinels on the canvas context note the text, the pod and
// the walls of each animation frame, and a small autopilot holds or releases the thruster to
// steer the pod it sees through the gaps it sees. The first test runs in real time on the
// browser's own frames. The second flies on Playwright's clock: the game still runs every frame
// at the normal step, but it stands still while the autopilot decides, so a slow machine cannot
// crash the pod. Math.random is seeded so that every run meets the same walls.
//
// Two tests leave a run halfway with BACK: a new best must be saved, and a lower score must not
// overwrite the best that is already there.

const ID = "game3";
const HI_KEY = `gameland.hi.${ID}`;
const WALLS = 3;

type Wall = { x: number; w: number; top: number; bottom: number };
type Frame = { n: number; texts: string[]; pod: { x: number; y: number; r: number } | null; walls: Wall[] };

function installSentinels(): void {
  const w = window as any;
  let seed = 20260717;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let drawing: any = null, edge: any = null;
  w.__frame = { n: 0, texts: [], pod: null, walls: [] };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], pod: null, walls: [] };
    edge = null;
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
  const ellipse = proto.ellipse;
  proto.ellipse = function (this: CanvasRenderingContext2D, ...a: [number, number, number, number, number, number, number, boolean?]) {
    if (drawing) { drawing.pod = { x: a[0], y: a[1], r: a[3] }; }   // the pod is the only ellipse
    return ellipse.apply(this, a);
  };
  const fillRect = proto.fillRect;
  proto.fillRect = function (this: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) {
    // Each wall has two 6 px light strips: the lower edge of its upper half, then the upper edge of its lower half.
    if (drawing && height === 6) {
      if (edge) { drawing.walls.push({ x, w: width, top: edge.y + 6, bottom: y }); edge = null; } else { edge = { y }; }
    }
    return fillRect.call(this, x, y, width, height);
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

// A finger (mouse button) on the small window, the space bar on the desktop one.
async function hold(page: Page, touch: boolean): Promise<void> {
  if (touch) {
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.down();
  } else { await page.keyboard.down("Space"); }
}
async function release(page: Page, touch: boolean): Promise<void> {
  if (touch) { await page.mouse.up(); } else { await page.keyboard.up("Space"); }
}

// Fly through the gaps until the HUD shows `target` points, then let go.
async function fly(page: Page, touch: boolean, target: number): Promise<Frame> {
  const { height } = page.viewportSize()!;
  let f = await look(page), before = f.pod!.y, holding = false;
  for (let i = 0; i < 600 && hud(f, "SCORE") < target; i++) {
    expect(f.texts, "the autopilot keeps the pod in the gaps").not.toContain("CRASHED");
    const pod = f.pod!, next = f.walls.find((wall) => wall.x + wall.w > pod.x - pod.r);
    const goal = next ? (next.top + next.bottom) / 2 : height / 2;
    // Look four steps ahead, or the pod swings past the middle of the gap.
    const thrust = pod.y + (pod.y - before) * 4 > goal;
    if (thrust !== holding) { await (thrust ? hold : release)(page, touch); holding = thrust; }
    before = pod.y;
    f = await play(page, 32);
  }
  if (holding) { await release(page, touch); }
  return f;
}

async function fallUntilCrash(page: Page): Promise<Frame> {
  let f = await look(page);
  for (let i = 0; i < 100 && !f.texts.includes("CRASHED"); i++) { f = await play(page, 50); }
  expect(f.texts, "letting go ends the run").toContain("CRASHED");
  return f;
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
  await hold(page, touch);   // the first press starts the run
  await release(page, touch);
  const f = await fly(page, touch, 1);
  const score = hud(f, "SCORE");
  expect(score, "the run scored").toBeGreaterThan(0);
  expect(Number(await stored(page)), "the score is already saved before BACK").toBeGreaterThanOrEqual(score);
  expect(hud(f, "BEST"), "the HUD includes this run").toBeGreaterThanOrEqual(score);
  expect(f.texts, "the run is still on").not.toContain("CRASHED");
  await back(page).click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  return score;
}

for (const vp of [
  { name: "mobile 375x812", width: 375, height: 812, touch: true },
  { name: "desktop 1280x800", width: 1280, height: 800, touch: false },
]) {
  test.describe(`cave flyer at ${vp.name}`, () => {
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

      await expect.poll(async () => (await look(page)).n, { message: "the game draws frame after frame" }).toBeGreaterThan(30);
      expect((await look(page)).texts, "the game waits for the player").toContain("Hold to fly");

      // One tap starts the run, and with nobody at the thruster the pod falls to its end.
      await hold(page, vp.touch);
      await release(page, vp.touch);
      await expect.poll(async () => (await look(page)).texts, { message: "the run plays out in real time" }).toContain("CRASHED");

      await back(page).click();
      await expect(page.locator("#main-menu")).toHaveClass(/active/);
      await expect(page.locator(`#${ID}`)).not.toBeVisible();
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });

    test("scores walls, crashes, restarts and keeps the best", async ({ page }) => {
      await page.clock.install({ time: 0 });
      await page.addInitScript(installSentinels);
      await openMenu(page);
      await page.clock.pauseAt(60_000);
      await openGame(page);

      let f = await play(page, 100);
      expect(f.texts).toContain("Hold to fly");
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "BEST")).toBe(0);

      // The pod is really on the canvas, in its yellow.
      const paint = await page.evaluate(([sel, x, y]) => {
        const cv = document.querySelector(sel as string) as HTMLCanvasElement;
        return Array.from(cv.getContext("2d")!.getImageData(x as number, y as number, 1, 1).data);
      }, [`#${ID} canvas`, Math.round(f.pod!.x - f.pod!.r / 2), Math.round(f.pod!.y)]);
      expect(paint, "the pod is painted where it was drawn").toEqual([255, 210, 58, 255]);

      // Holding lifts the pod, letting go drops it.
      const rest = f.pod!.y;
      await hold(page, vp.touch);
      f = await play(page, 200);
      const lifted = f.pod!.y;
      expect(lifted, "holding lifts the pod").toBeLessThan(rest - 5);
      expect(f.texts, "the prompt goes away once flying").not.toContain("Hold to fly");
      await release(page, vp.touch);
      f = await play(page, 600);   // it coasts upwards for a moment first
      expect(f.pod!.y, "letting go drops the pod").toBeGreaterThan(lifted + 5);
      expect(hud(f, "SCORE"), "no point before the first wall").toBe(0);

      // Every wall passed is one point.
      for (let n = 1; n <= WALLS; n++) {
        f = await fly(page, vp.touch, n);
        expect(hud(f, "SCORE"), `wall ${n} is worth one point`).toBe(n);
      }

      // The crash shows the score as a new best and saves it.
      f = await fallUntilCrash(page);
      expect(f.texts).toContain(`Score  ${WALLS}`);
      expect(f.texts).toContain(`★ NEW BEST  ${WALLS}`);
      expect(await stored(page), "the best is saved").toBe(String(WALLS));

      // The next press starts a fresh run that knows the best.
      await hold(page, vp.touch);
      await release(page, vp.touch);
      f = await play(page, 100);
      expect(f.texts, "the crash screen is gone").not.toContain("CRASHED");
      expect(f.texts).toContain("Hold to fly");
      expect(hud(f, "SCORE")).toBe(0);
      expect(hud(f, "BEST")).toBe(WALLS);
      expect(f.walls, "the old walls are gone").toEqual([]);

      // A run without a point leaves the best alone.
      await hold(page, vp.touch);
      await release(page, vp.touch);
      f = await fallUntilCrash(page);
      expect(f.texts).toContain("Score  0");
      expect(f.texts).toContain(`Best  ${WALLS}`);
      expect(await stored(page), "a worse run does not touch the best").toBe(String(WALLS));

      // The best survives a reload, in storage and on screen.
      await page.reload();
      expect(await stored(page), "the best survives a reload").toBe(String(WALLS));
      await openMenu(page);
      await openGame(page);
      expect(hud(await play(page, 100), "BEST"), "the game shows the saved best after a reload").toBe(WALLS);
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
