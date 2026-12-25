import { test, expect, type Page } from "@playwright/test";

// Regression: Snake could put a fruit under the BACK button, where the player cannot see it.
//
// The board fills the window and the button lies over its bottom-left corner: about 24 of the
// 1400 cells on a phone and 4 of the 1000 in a 1280 by 800 window. A fruit landed there in
// roughly one of 60 bites on a phone, and the run went on with no fruit in sight.
//
// Fix: a cell under the button is never picked for a fruit.
//
// The test rigs Math.random so that the first cell the game tries for its second fruit is the
// bottom-left one, eats the first fruit (it is dead ahead) and reads where the next fruit is
// drawn. A sentinel on the canvas context keeps the fruit's circle, which is the one drawn in the
// fruit's red. Proven to fail before the fix (the fruit sits behind the button at both sizes).

type Fruit = { x: number; y: number; r: number } | null;

function installSentinels(): void {
  const w = window as any;
  let n = 0;
  Math.random = () => (n++ % 2 ? 0.999 : 0.02);   // column 0, bottom row, over and over
  w.__fruit = null; w.__texts = [];
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => { w.__texts = []; cb(ts); });
  const proto = CanvasRenderingContext2D.prototype;
  const arc = proto.arc;
  proto.arc = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof arc>) {
    if (this.fillStyle === "#ff5a50") { w.__fruit = { x: a[0], y: a[1], r: a[2] }; }
    return arc.apply(this, a);
  };
  const fillText = proto.fillText;
  proto.fillText = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof fillText>) {
    w.__texts.push(String(a[0]));
    return fillText.apply(this, a);
  };
}

const fruit = (page: Page) => page.evaluate(() => (window as any).__fruit as Fruit);
const length = (page: Page) => page.evaluate(() => {
  const text = ((window as any).__texts as string[]).find((t) => t.startsWith("LENGTH "));
  return text ? Number(text.slice(7)) : -1;
});

for (const vp of [
  { name: "mobile 375x812", width: 375, height: 812 },
  { name: "desktop 1280x800", width: 1280, height: 800 },
]) {
  test(`snake never hides a fruit under BACK at ${vp.name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.clock.install({ time: 0 });
    await page.addInitScript(installSentinels);
    await page.clock.pauseAt(60_000);
    await page.goto("/");
    await page.locator("#splash-screen").click();
    await page.locator('#main-menu button[name="snake"]').click();
    await expect(page.locator("#snake")).toHaveClass(/active/);
    await page.clock.runFor(100);
    const first = await fruit(page);
    expect(first, "the first fruit is drawn").not.toBeNull();

    await page.keyboard.press("ArrowRight");   // start the run; the first fruit is dead ahead
    for (let i = 0; i < 60 && (await length(page)) < 1; i++) { await page.clock.runFor(50); }
    expect(await length(page), "the snake ate the first fruit").toBe(1);
    await page.clock.runFor(50);

    const next = (await fruit(page))!;
    expect(next, "a new fruit is drawn somewhere else").not.toEqual(first);
    const button = (await page.locator("#snake button").boundingBox())!;
    const clear = next.x + next.r <= button.x || next.x - next.r >= button.x + button.width
      || next.y + next.r <= button.y || next.y - next.r >= button.y + button.height;
    expect(clear, `the fruit at ${Math.round(next.x)}, ${Math.round(next.y)} is clear of the BACK button`).toBe(true);
    expect(errors, "no console error or unhandled throw").toEqual([]);
  });
}
