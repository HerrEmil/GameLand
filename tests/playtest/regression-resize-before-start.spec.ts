import { test, expect, type Page } from "@playwright/test";

// Regression: turning the phone before starting Cave Flyer or Sky Hopper lost the first run.
//
// Both games place the player when the screen opens, in pixels of the window as it is then, and
// wait for a first tap. A resize while they waited left the player where the old window had it.
// Open either game on a phone held upright, turn the phone on its side to play, and the pod or
// the hopper was below the bottom edge: nothing to see behind the "tap to start" text, and the
// first tap ended the run on its first frame (CRASHED, GAME OVER). A desktop window made
// shorter before starting did the same.
//
// Fix: a resize before the run has started lays the run out again for the new window, as Snake
// does. A resize during a run is left alone here.
//
// The games are watched from outside: sentinels on the canvas context note the text of each
// animation frame and where the pod (the only ellipse) or the hopper (the origin its circles
// are drawn around) is. The games run on Playwright's clock, a frame at a time. Proven to fail
// before the fix in both games and to pass after it.

type Frame = { n: number; texts: string[]; ellipseY: number; arcY: number };

function installSentinels(): void {
  const w = window as any;
  let drawing: any = null;
  w.__frame = { n: 0, texts: [], ellipseY: -1, arcY: -1 };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => {
    drawing = { n: w.__frame.n + 1, texts: [], ellipseY: -1, arcY: -1 };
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
    if (drawing) { drawing.ellipseY = a[1]; }
    return ellipse.apply(this, a);
  };
  const arc = proto.arc;
  proto.arc = function (this: CanvasRenderingContext2D, ...a: [number, number, number, number, number, boolean?]) {
    if (drawing) { drawing.arcY = this.getTransform().f; }
    return arc.apply(this, a);
  };
}

// Draw `frames` more frames, 0.033 s apart, and return the last.
async function play(page: Page, frames: number): Promise<Frame> {
  for (let i = 0; i < frames; i++) { await page.clock.fastForward(33); }
  return page.evaluate(() => (window as any).__frame as Frame);
}

const GAMES = [
  { id: "game3", name: "cave flyer", prompt: "Hold to fly", over: "CRASHED", playerY: (f: Frame) => f.ellipseY },
  { id: "sky-hopper", name: "sky hopper", prompt: "Tap / press to start", over: "GAME OVER", playerY: (f: Frame) => f.arcY },
];

for (const g of GAMES) {
  test(`${g.name} can be started after the phone is turned on its side`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 375, height: 812 });
    await page.clock.install({ time: 0 });
    await page.addInitScript(installSentinels);
    await page.goto("/");
    await expect(page.locator("#splash-screen")).toHaveClass(/active/);
    await page.locator("#splash-screen").click();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);
    await page.clock.pauseAt(60_000);
    await page.locator(`#main-menu button[name="${g.id}"]`).click();
    await expect(page.locator(`#${g.id}`)).toHaveClass(/active/);

    let f = await play(page, 3);
    expect(f.texts, "the game waits for the first tap").toContain(g.prompt);
    expect(g.playerY(f), "upright: the player is on screen").toBeGreaterThan(0);
    expect(g.playerY(f), "upright: the player is on screen").toBeLessThan(812);

    // Turn the phone on its side before starting.
    await page.setViewportSize({ width: 812, height: 375 });
    await expect
      .poll(() => page.evaluate((id) => (document.querySelector(`#${id} canvas`) as HTMLCanvasElement).height, g.id), { message: "the game saw the window turn" })
      .toBe(375);
    f = await play(page, 3);
    expect(f.texts, "the game still waits").toContain(g.prompt);
    expect.soft(g.playerY(f), "on its side: the player is on screen").toBeGreaterThan(0);
    expect.soft(g.playerY(f), "on its side: the player is on screen").toBeLessThan(375);

    // The first tap starts a run that is still going a quarter of a second later.
    await page.mouse.click(406, 187);
    f = await play(page, 8);
    expect.soft(f.texts, "the tap started the run").not.toContain(g.prompt);
    expect.soft(f.texts, "the run did not end on its first frame").not.toContain(g.over);

    expect(errors, "no console error or unhandled throw").toEqual([]);
  });
}
