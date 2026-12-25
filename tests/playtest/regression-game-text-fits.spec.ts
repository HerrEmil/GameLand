import { test, expect, type Page } from "@playwright/test";

// Regression: on a phone-wide window seven games drew their end screen wider than the window.
// "GAME OVER", "CRASHED" and "Tap or press Space to play again" were cut off at both edges
// (Block Breaker, Road Cross, Dash Run, Sky Hopper, Cave Flyer, Tower Stack, Bear Hunt), and
// Bear Hunt's time bar covered the last digits of the score and of the best.
//
// The page sets width=device-width, so a phone draws the games at its own width (320 to 430 px).
// Before it did, a phone drew them on a 980 px page shrunk to fit, and only a narrow desktop
// window showed the cut-off text.
//
// Fix: those titles and replay lines scale with the window's width, as Snake's and Astro Drift's
// already did, and Bear Hunt's time bar takes only the room that the score and the best leave.
//
// How it is checked: a sentinel on the canvas context measures every text a game draws and notes
// each one that reaches past the canvas. Each of the seven games is played badly, on Playwright's
// clock with a seeded Math.random, until its end screen is up, in the narrowest window a phone
// has (320 px). The other six games already sized their text from the window or from their board.

const GAMES = ["bear-hunt", "game2", "game3", "game4", "road-cross", "dash-run", "sky-hopper"];
const END = /^(★ NEW BEST|Best)\s/;   // every one of these end screens has one of the two lines

type Span = { text: string; left: number; right: number };
type Frame = { texts: Span[]; bars: { left: number; right: number }[] };

function installSentinels(): void {
  const w = window as any;
  let seed = 20260717;
  Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  let drawing: Frame | null = null;
  w.__frame = { texts: [], bars: [] };
  w.__outside = {};
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { texts: [], bars: [] };
    cb(ts);
    if (drawing.texts.length) { w.__frame = drawing; }
    drawing = null;
  });

  const proto = CanvasRenderingContext2D.prototype;
  const fillText = proto.fillText;
  proto.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, ...rest: [number, number?]) {
    const t = String(text), width = this.measureText(t).width, m = this.getTransform();
    const start = this.textAlign === "center" ? x - width / 2 : this.textAlign === "right" ? x - width : x;
    const span = { text: t, left: m.a * start + m.e, right: m.a * (start + width) + m.e };
    drawing?.texts.push(span);
    if (span.left < -0.5 || span.right > this.canvas.width + 0.5) {
      w.__outside[t.replace(/\d+/g, "#")] = `"${t}" spans ${Math.round(span.left)} to ${Math.round(span.right)} of ${this.canvas.width} px`;
    }
    return fillText.call(this, text, x, ...rest);
  };
  const roundRect = proto.roundRect;
  proto.roundRect = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof roundRect>) {
    drawing?.bars.push({ left: a[0], right: a[0] + a[2] });
    return roundRect.apply(this, a);
  };
}

const look = (page: Page) => page.evaluate(() => (window as any).__frame as Frame);
const outside = (page: Page) => page.evaluate(() => Object.values((window as any).__outside) as string[]);

// Open the game on a paused test clock, once the fonts are in and its first frame is drawn.
async function open(page: Page, id: string): Promise<void> {
  await page.clock.install({ time: 0 });
  await page.addInitScript(installSentinels);
  await page.clock.pauseAt(60_000);
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  await page.evaluate(() => Promise.all([document.fonts.load("26px Roboto"), document.fonts.load("bold 72px Roboto")]));
  await page.locator(`#main-menu button[name="${id}"]`).click();
  await expect(page.locator(`#${id}`)).toHaveClass(/active/);
  for (let i = 0; i < 40 && !(await look(page)).texts.length; i++) { await page.clock.runFor(50); }
  expect((await look(page)).texts.length, "the game draws its start screen").toBeGreaterThan(0);
}

// Play badly until the end screen is up: a tap in the middle now and then, a key in between.
async function playToTheEnd(page: Page, id: string): Promise<boolean> {
  const { width, height } = page.viewportSize()!;
  const keys = ["Space", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"];
  // Sky Hopper climbs by itself; only steering off its ladder of platforms ends the run.
  const steerOff = id === "sky-hopper";
  if (steerOff) { await page.mouse.click(width / 2, height / 2); await page.keyboard.down("ArrowLeft"); }
  for (let step = 0; step < 240; step++) {
    if ((await look(page)).texts.some((t) => END.test(t.text))) { return true; }
    if (!steerOff && step % 6 === 0) { await page.mouse.click(width / 2, height / 2); }
    if (!steerOff && step % 6 === 3) { await page.keyboard.press(keys[Math.floor(step / 6) % keys.length]); }
    await page.clock.runFor(500);
  }
  return false;
}

test.describe("game text on a phone", () => {
  let errors: string[];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
  });

  for (const id of GAMES) {
    test(`${id} keeps its text inside a 320 px wide window`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await open(page, id);
      expect(await playToTheEnd(page, id), "the end screen came up").toBe(true);
      await page.clock.runFor(300);
      expect(await outside(page), "no text reaches past the window's edges").toEqual([]);
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });
  }

  for (const width of [320, 375]) {
    test(`Bear Hunt's time bar stays clear of the score and the best at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.addInitScript(() => localStorage.setItem("gameland.hi.bear-hunt", "8888"));
      await open(page, "bear-hunt");
      const f = await look(page);
      const score = f.texts.find((t) => t.text.startsWith("SCORE "))!, best = f.texts.find((t) => t.text === "BEST 8888")!;
      expect(score && best, "the HUD shows the score and the saved best").toBeTruthy();
      const bar = f.bars[0];   // the bar's track; its fill is drawn after it
      expect(bar, "the HUD draws the time bar").toBeTruthy();
      expect(bar.left, "the bar starts after the score").toBeGreaterThan(score.right);
      expect(bar.right, "the bar ends before the best").toBeLessThan(best.left);
      expect(bar.right - bar.left, "the bar is still wide enough to read").toBeGreaterThanOrEqual(40);
      expect(errors, "no console error or unhandled throw").toEqual([]);
    });
  }
});
