import { test, expect, type Page } from "@playwright/test";

// Regression: a run that only equalled the best was announced as a NEW BEST.
//
// Road Cross, Dash Run, Sky Hopper, Star Blaster, Tetra and Missile Command save a new best
// the moment it is set, so by the end of a run the best is never below the score. Their end
// screens decided "★ NEW BEST" by score >= best, which is also true when the run merely ties
// the best it started with. Road Cross scores in single rows, so there a tie is an everyday
// result. Six other games compare with the best from before the run and were right; 2048 has
// no such line.
//
// Fix: these six remember whether the run itself raised the best.
//
// Each test plays the same run twice. Math.random is pinned and the game runs on Playwright's
// clock a frame at a time with the same key presses, so the second run ends on exactly the
// first run's score: a tie. The end screens are read through a fillText sentinel. Proven to
// fail before the fix and to pass after it.
//
// Missile Command has the same fix and no test here: a run to its end screen cannot be made
// shorter than three waves, and two of them took this spec from 6 to 28 seconds. It was run
// once with the others (aim at the right-hand edge, fire as the first warheads pass, then leave
// the cities to their fate): the second run ended on 1030 again under "★ NEW BEST 1030" before
// the fix, and under "Score 1030" after it.

type Frame = { n: number; texts: string[] };

function installSentinels(): void {
  const w = window as any;
  Math.random = () => 0.999;   // the same "luck" in every run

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

// Draw one more frame, 0.033 s after the last, and return its text.
async function frame(page: Page): Promise<string[]> {
  await page.clock.fastForward(33);
  return page.evaluate(() => ((window as any).__frame as Frame).texts);
}

// Play frame by frame until the end screen is up; `act` presses this frame's keys, if any.
async function untilOver(page: Page, act: (i: number) => Promise<void>): Promise<string[]> {
  let texts: string[] = [];
  for (let i = 0; i < 6000 && !texts.includes("GAME OVER"); i++) {
    await act(i);
    texts = await frame(page);
  }
  expect(texts, "the run ended").toContain("GAME OVER");
  return texts;
}

// Each game: one run from a fresh start to its end screen, the same way every time, that scores.
const GAMES: { id: string; run: (page: Page) => Promise<string[]> }[] = [
  // Hop forward blindly until the traffic has taken all three lives.
  { id: "road-cross", run: (page) => untilOver(page, async (i) => { if (i % 12 === 0) { await page.keyboard.press("ArrowUp"); } }) },
  // Start, then run into the first cactus.
  { id: "dash-run", run: (page) => untilOver(page, async (i) => { if (i === 0) { await page.keyboard.press("Space"); } }) },
  // Start, then steer off the ladder of platforms for half a second and fall.
  {
    id: "sky-hopper",
    run: (page) => untilOver(page, async (i) => {
      if (i === 0) { await page.keyboard.press("Space"); }
      if (i === 30) { await page.keyboard.down("ArrowLeft"); }
      if (i === 45) { await page.keyboard.up("ArrowLeft"); }
    }),
  },
  // Start and never steer: the ship shoots what passes over it until the invaders reach it.
  { id: "star-blaster", run: (page) => untilOver(page, async (i) => { if (i === 0) { await page.keyboard.press("Space"); } }) },
  // Drop every piece where it appears until the well is full.
  { id: "tetra", run: (page) => untilOver(page, async (i) => { if (i % 3 === 0) { await page.keyboard.press("Space"); } }) },
];

const newBest = (texts: string[]) => texts.find((t) => t.startsWith("★ NEW BEST"));

for (const g of GAMES) {
  test(`${g.id} does not call a tie with the best a new best`, async ({ page }) => {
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
    await page.locator(`#main-menu button[name="${g.id}"]`).click();
    await expect(page.locator(`#${g.id}`)).toHaveClass(/active/);
    await frame(page);

    // First run: nothing is saved yet, so any score is a new best.
    const first = await g.run(page);
    expect(newBest(first), "the first run sets a new best").toBeDefined();
    const score = Number(newBest(first)!.replace(/\D+/g, ""));
    expect(score, "the first run scored").toBeGreaterThan(0);
    expect(await page.evaluate((id) => localStorage.getItem("gameland.hi." + id), g.id), "and it is saved").toBe(String(score));

    // Second run, played the same way: the same score.
    await page.keyboard.press("Space");
    expect(await frame(page), "Space starts over").not.toContain("GAME OVER");
    const second = await g.run(page);
    expect(second.some((t) => new RegExp(`^(Score|Height)\\s+${score}$`).test(t)), `the second run ends on ${score} as well: ${second.join(" | ")}`).toBe(true);
    expect(newBest(second), "a tie is not a new best").toBeUndefined();

    expect(errors, "no console error or unhandled throw").toEqual([]);
  });
}
