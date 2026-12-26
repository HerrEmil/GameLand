import { test, expect, type Page } from "@playwright/test";

// Regression: a piece that completed more than one row removed the wrong rows.
//
// Tetra collects the full rows from the bottom up and then removes them one by one. It took
// one off each row's index for every row already removed, which is right only for a list that
// runs from the top down. A double clear removed the lower full row and the row ABOVE the upper
// one: the blocks resting on the cleared rows vanished, and the second full row stayed on the
// floor until the next piece locked and cleared it as one more line. A four-row clear left two
// full rows and deleted two rows that were not full. Single clears were fine.
//
// Fix: the rows come out in the bottom-up order they were found in, with no offset.
//
// The game is watched from outside: a fillRect sentinel notes the well and every block of each
// animation frame. Math.random is pinned so the bag is never shuffled and the pieces arrive as
// L J Z S T O I. The keys below build two rows with one column open and three blocks resting on
// them, then stand the I in that column. The game runs on Playwright's clock, so no piece falls
// on its own while the keys are pressed. Proven to fail before the fix and to pass after it.

const ID = "tetra";
const LETTER: Record<string, string> = {
  "#4cd7e6": "I", "#f5d33a": "O", "#b46be0": "T", "#5fd06a": "S", "#ff5d6c": "Z", "#5a8dff": "J", "#ff9f43": "L",
};

type Rect = { x: number; y: number; w: number; h: number; fill: string };
type Frame = { n: number; texts: string[]; rects: Rect[] };

function installSentinels(): void {
  const w = window as any;
  Math.random = () => 0.999;   // every shuffle swap is a no-op: the bag stays in its written order

  let drawing: any = null;
  w.__frame = { n: 0, texts: [], rects: [] };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], rects: [] };
    cb(ts);
    if (drawing.rects.length) { w.__frame = drawing; }
    drawing = null;
  });

  const proto = CanvasRenderingContext2D.prototype;
  const fillText = proto.fillText;
  proto.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number, number?]) {
    drawing?.texts.push(String(text));
    return fillText.call(this, text, ...rest);
  };
  const fillRect = proto.fillRect;
  proto.fillRect = function (this: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) {
    drawing?.rects.push({ x, y, w: width, h: height, fill: String(this.fillStyle) });
    return fillRect.call(this, x, y, width, height);
  };
}

// Let the game run for `ms` on the test clock and return the last frame it drew.
async function play(page: Page, ms: number): Promise<Frame> {
  await page.clock.runFor(ms);
  return page.evaluate(() => (window as any).__frame as Frame);
}

// The bottom `rows` rows of the well as text, one letter per block. The well is the dark panel
// drawn 3 px larger than the grid; a block is a square 2 px smaller than a cell.
function stack(f: Frame, rows: number): string[] {
  const well = f.rects.find((r) => r.fill === "#0a0d1c");
  expect(well, "the well is drawn").toBeDefined();
  const cell = (well!.w - 6) / 10;
  const grid = Array.from({ length: 20 }, () => new Array<string>(10).fill("."));
  for (const r of f.rects) {
    if (r.w !== cell - 2 || r.h !== cell - 2 || !LETTER[r.fill]) { continue; }
    grid[Math.round((r.y - 1 - (well!.y + 3)) / cell)][Math.round((r.x - 1 - (well!.x + 3)) / cell)] = LETTER[r.fill];
  }
  return grid.slice(20 - rows).map((row) => row.join(""));
}

// Turn the falling piece `turns` times, slide it `slide` columns (left if negative) and drop it.
async function drop(page: Page, turns: number, slide: number): Promise<void> {
  for (let i = 0; i < turns; i++) { await page.keyboard.press("ArrowUp"); }
  for (let i = 0; i < Math.abs(slide); i++) { await page.keyboard.press(slide < 0 ? "ArrowLeft" : "ArrowRight"); }
  await page.keyboard.press("Space");
}

test("tetra clears both rows of a double and keeps the blocks that rested on them", async ({ page }) => {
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
  await page.locator(`#main-menu button[name="${ID}"]`).click();
  await expect(page.locator(`#${ID}`)).toHaveClass(/active/);

  await drop(page, 0, -3);   // L
  await drop(page, 0, 0);    // J
  await drop(page, 0, 2);    // Z
  await drop(page, 1, -1);   // S
  await drop(page, 3, 4);    // T
  await drop(page, 0, -4);   // O

  let f = await play(page, 50);
  expect(stack(f, 5), "two rows are full but for the last column").toEqual([
    "..........",
    "...S......",
    "OO.SS...T.",
    "OOLJSZZTT.",
    "LLLJJJZZT.",
  ]);
  expect(f.texts).toContain("LVL 0   LINES 0");

  await drop(page, 1, 4);    // I, upright in the open column

  f = await play(page, 50);
  expect(stack(f, 5), "both rows are gone and what rested on them came down two rows").toEqual([
    "..........",
    "..........",
    "..........",
    "...S.....I",
    "OO.SS...TI",
  ]);
  expect(f.texts).toContain("LVL 0   LINES 2");

  // The next piece only lands: no row is left over to be cleared late.
  await drop(page, 0, 0);    // L
  f = await play(page, 50);
  expect(f.texts, "the double counted as two lines, once").toContain("LVL 0   LINES 2");

  expect(errors, "no console error or unhandled throw").toEqual([]);
});
