import { test, expect, type Page } from "@playwright/test";

// Regression: Road Cross stopped scoring rows after the first crossing.
//
// Each new furthest row is a point and reaching the far bank adds a bonus of one point per row
// crossed. The bonus was made by counting the finished crossing twice for a moment, and the
// score only ever moves up: on every later crossing the frog had to reach the far bank again
// before its rows caught up with the score. From the second crossing on, the score stood still
// all the way over and jumped at the bank, and the bonus was gone.
//
// Fix: a finished crossing is worth its rows and its bonus for good, so the first row of the
// next crossing is a point again.
//
// The game is watched from outside: sentinels on the canvas context note the text, the frog and
// the cars of each animation frame, and a small autopilot waits on the grass until the lanes
// ahead are clear of the frog's column for as long as it takes to hop over them. The game runs
// on Playwright's clock, a frame at a time. Proven to fail before the fix and to pass after it.

const ID = "road-cross";
const HI_KEY = `gameland.hi.${ID}`;
const FRAMES_PER_HOP = 3;   // a hop takes 0.09 s; a frame here is 0.033 s

type Car = { x: number; y: number; w: number; h: number };
type Frame = { n: number; texts: string[]; frog: { x: number; y: number } | null; cars: Car[]; cell: number };

function installSentinels(): void {
  const w = window as any;
  const CARS = ["#e14b4b", "#f0a52e", "#e8d23a", "#4bb1e1", "#c46be0", "#3ec98a"];
  let drawing: any = null;
  w.__frame = { n: 0, texts: [], frog: null, cars: [], cell: 0 };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], frog: null, cars: [], cell: 0 };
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
    if (drawing) { drawing.frog = { x: a[0], y: a[1] }; }   // the frog is the only ellipse
    return ellipse.apply(this, a);
  };
  const roundRect = proto.roundRect;
  proto.roundRect = function (this: CanvasRenderingContext2D, ...a: [number, number, number, number, any?]) {
    // A car's body is in one of the six car colours; its window is not.
    if (drawing && CARS.includes(String(this.fillStyle))) { drawing.cars.push({ x: a[0], y: a[1], w: a[2], h: a[3] }); }
    return roundRect.apply(this, a);
  };
  const setLineDash = proto.setLineDash;
  proto.setLineDash = function (this: CanvasRenderingContext2D, segments: number[]) {
    if (drawing && segments.length) { drawing.cell = segments[0] / 0.4; }   // lane dashes are 0.4 of a column
    return setLineDash.call(this, segments);
  };
}

function hud(f: Frame, label: "SCORE" | "BEST"): number {
  const text = f.texts.find((t) => t.startsWith(`${label} `));
  expect(text, `the HUD shows ${label}`).toBeDefined();
  return Number(text!.slice(label.length + 1));
}

// Sees the road as rows counted from the near bank (row 0) and hops when it is safe.
class Frog {
  private before: Frame | null = null;
  now!: Frame;
  constructor(private page: Page, private height: number) {}

  // Draw one more frame.
  async frame(): Promise<Frame> {
    await this.page.clock.fastForward(33);
    this.before = this.now ?? null;
    this.now = await this.page.evaluate(() => (window as any).__frame as Frame);
    return this.now;
  }

  private lane(): number { return this.now.cars[0].h / 0.66; }   // a car is 0.66 of its lane high
  private rowAt(y: number): number { return Math.floor((this.height - y) / this.lane()); }
  private carsIn(f: Frame, row: number): Car[] { return f.cars.filter((c) => this.rowAt(c.y + c.h / 2) === row); }
  rows(): number { return Math.round(this.height / this.lane()); }
  row(): number { return this.rowAt(this.now.frog!.y); }

  // How far the cars of a row move per frame: the smallest step from a car before to a car now.
  private step(row: number): number {
    let step = Infinity;
    for (const a of this.carsIn(this.now, row)) {
      for (const b of this.carsIn(this.before!, row)) { if (Math.abs(a.x - b.x) < Math.abs(step)) { step = a.x - b.x; } }
    }
    return step;
  }

  // The `nth` lane ahead (1 is the next row) stays clear of the frog's column while the frog,
  // hopping without a pause from now on, is in it.
  private clear(row: number, nth: number): boolean {
    const from = (nth - 1) * FRAMES_PER_HOP + 1, to = (nth - 1) * FRAMES_PER_HOP + 5;
    const x = this.now.frog!.x, reach = this.now.cell * 0.35, step = this.step(row);
    for (const car of this.carsIn(this.now, row)) {
      for (let n = from; n <= to; n++) {
        if (car.x + step * n < x + reach && car.x + car.w + step * n > x - reach) { return false; }
      }
    }
    return true;
  }

  // From the grass the frog stands on, wait for a gap and hop over the lanes to the next grass.
  async toNextGrass(): Promise<Frame> {
    for (let i = 0; i < 900; i++) {
      const row = this.row();
      let lanes = 0;
      while (this.carsIn(this.now, row + lanes + 1).length) { lanes++; }
      let safe = true;
      for (let nth = 1; nth <= lanes && safe; nth++) { safe = this.clear(row + nth, nth); }
      if (safe) {
        for (let hop = 0; hop <= lanes; hop++) {
          await this.page.keyboard.press("ArrowUp");
          for (let n = 0; n < FRAMES_PER_HOP; n++) { await this.frame(); }
        }
        return this.now;
      }
      await this.frame();
    }
    throw new Error("the lanes never opened");
  }
}

test("road cross scores every row of a second crossing, and its bonus", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.install({ time: 0 });
  await page.addInitScript(installSentinels);
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  await page.clock.pauseAt(60_000);
  await page.locator(`#main-menu button[name="${ID}"]`).click();
  await expect(page.locator(`#${ID}`)).toHaveClass(/active/);

  const frog = new Frog(page, 800);
  await frog.frame();
  expect(hud(frog.now, "SCORE")).toBe(0);

  // A hop back from the near bank goes nowhere, but it starts the traffic.
  await page.keyboard.press("ArrowDown");
  await frog.frame();
  await frog.frame();
  const far = frog.rows() - 1;
  expect(frog.row(), "the frog waits on the near bank").toBe(0);

  // First crossing: a point for every row, then the bonus at the far bank.
  let f = await frog.toNextGrass();
  while (frog.row() !== 0) {   // reaching the far bank puts the frog back on the near one
    expect(hud(f, "SCORE"), `row ${frog.row()} of the first crossing`).toBe(frog.row());
    f = await frog.toNextGrass();
  }
  expect(hud(f, "SCORE"), "a crossing is worth its rows and as much again").toBe(2 * far);
  expect(f.texts, "no car touched the frog").toContain("♥ ♥ ♥");

  // Second crossing: the rows count again.
  f = await frog.toNextGrass();
  expect(frog.row(), "the frog is on the first grass").toBe(3);
  expect(hud(f, "SCORE"), "three rows into the second crossing are three more points").toBe(2 * far + 3);
  while (frog.row() !== 0) { f = await frog.toNextGrass(); }
  expect(hud(f, "SCORE"), "the second crossing is worth as much as the first").toBe(4 * far);
  expect(f.texts, "no car touched the frog").toContain("♥ ♥ ♥");

  expect(hud(f, "BEST"), "the best on screen follows the score").toBe(4 * far);
  expect(await page.evaluate((k) => localStorage.getItem(k), HI_KEY), "and so does the saved best").toBe(String(4 * far));
  expect(errors, "no console error or unhandled throw").toEqual([]);
});
