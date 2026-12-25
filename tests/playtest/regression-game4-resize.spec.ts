import { test, expect, type Page } from "@playwright/test";

// Regression: Tower Stack lost its tower when the window changed width mid-run.
//
// Slabs are stored in pixels. `size()` took the new viewport and new metrics
// but left the slabs where they were, so after a shrink the tower sat outside
// the canvas: 1280 wide to 375 wide put it wholly off screen (x 430 to 850),
// and the sliding slab, clamped to a range that had gone negative, could no
// longer reach it. The next drop missed and ended the run, every time. Turning
// a phone from landscape to portrait left the tower half off screen.
//
// Fix: `size()` carries the tower and the sliding slab over to the new play
// area, so the picture is the same at the new width.
//
// The checks read the canvas the way a player sees it: slabs are the only
// bright, saturated pixels in the lower half. Proven to fail before the fix
// (no tower in view) and to pass after it.

async function openGame4(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  await page.locator('#main-menu button[name="game4"]').click();
  await expect(page.locator("#game4")).toHaveClass(/active/);
  await expect(page.locator("#game4 canvas")).toBeVisible();
}

type Extent = { lo: number; hi: number };
type View = { W: number; base: Extent; above: Extent };

// The x-extent of slab pixels on the tower's base row and on the row above it.
// Slab height mirrors the game's own rule (5% of the height, between 24 and 46
// px); the base sits one slab above the bottom edge.
function view(page: Page): Promise<View> {
  return page.evaluate(() => {
    const cv = document.querySelector("#game4 canvas") as HTMLCanvasElement;
    const ctx = cv.getContext("2d")!;
    const W = cv.width, H = cv.height;
    const bh = Math.max(24, Math.min(46, H * 0.05));
    const row = (y: number) => {
      const d = ctx.getImageData(0, Math.round(y), W, 1).data;
      let lo = -1, hi = -1;
      for (let x = 0; x < W; x++) {
        const r = d[x * 4], g = d[x * 4 + 1], b = d[x * 4 + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max > 150 && max - min > 80) { if (lo < 0) lo = x; hi = x; }
      }
      return { lo, hi };
    };
    return { W, base: row(H - 1.5 * bh), above: row(H - 2.5 * bh) };
  });
}

const width = (e: Extent) => (e.lo < 0 ? 0 : e.hi - e.lo + 1);
const overlap = (a: Extent, b: Extent) =>
  a.lo < 0 || b.lo < 0 ? 0 : Math.max(0, Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) + 1);

for (const c of [
  { name: "a wide window shrinks to phone width", from: { width: 1280, height: 800 }, to: { width: 375, height: 812 } },
  { name: "a phone turns from landscape to portrait", from: { width: 812, height: 375 }, to: { width: 375, height: 812 } },
  { name: "a phone-width window grows wide", from: { width: 375, height: 812 }, to: { width: 1280, height: 800 } },
]) {
  test(`tower stack keeps its tower in view and playable when ${c.name}`, async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

    await page.setViewportSize(c.from);
    await openGame4(page);
    await page.locator("#game4 canvas").click();          // start the slab sliding; nothing dropped yet

    const before = await view(page);
    expect(width(before.base), "the tower base is on screen before the resize").toBeGreaterThan(100);
    const share = width(before.base) / (before.W - 2 * Math.max(12, Math.min(60, before.W * 0.06)));

    await page.setViewportSize(c.to);
    await expect.poll(async () => (await view(page)).W, { message: "the canvas took the new width" }).toBe(c.to.width);

    // The whole tower is inside the canvas, clear of both edges, and takes the
    // same share of the play area as before.
    const after = await view(page);
    const margin = Math.max(12, Math.min(60, after.W * 0.06));
    expect(after.base.lo, "the tower's left edge is in view").toBeGreaterThanOrEqual(Math.floor(margin) - 1);
    expect(after.base.hi, "the tower's right edge is in view").toBeLessThanOrEqual(Math.ceil(after.W - margin));
    expect(width(after.base) / (after.W - 2 * margin), "the tower keeps its share of the play area").toBeCloseTo(share, 1);

    // The sliding slab still passes over the tower: wait for it to cover most
    // of the base, then drop it.
    await page.waitForFunction(() => {
      const cv = document.querySelector("#game4 canvas") as HTMLCanvasElement;
      const ctx = cv.getContext("2d")!;
      const W = cv.width, H = cv.height, bh = Math.max(24, Math.min(46, H * 0.05));
      const row = (y: number) => {
        const d = ctx.getImageData(0, Math.round(y), W, 1).data;
        let lo = -1, hi = -1;
        for (let x = 0; x < W; x++) {
          const r = d[x * 4], g = d[x * 4 + 1], b = d[x * 4 + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          if (max > 150 && max - min > 80) { if (lo < 0) lo = x; hi = x; }
        }
        return { lo, hi };
      };
      const base = row(H - 1.5 * bh), live = row(H - 2.5 * bh);
      if (base.lo < 0 || live.lo < 0) return false;
      const ov = Math.min(base.hi, live.hi) - Math.max(base.lo, live.lo) + 1;
      return ov > 0.7 * (base.hi - base.lo + 1);
    }, undefined, { timeout: 8000 });
    await page.keyboard.press("Space");

    // The dropped slab stays on the tower: once the trimmed-off piece has
    // tumbled away, the row above the base holds a still slab that overlaps
    // it, and the run goes on (a fall dims the whole canvas, which would hide
    // the base from this read).
    let landed = await view(page);
    await expect(async () => {
      const first = await view(page);
      await page.waitForTimeout(200);
      landed = await view(page);
      expect(landed.above, "the dropped slab stays where it landed").toEqual(first.above);
    }).toPass({ timeout: 6000 });
    expect(width(landed.base), "the run goes on after the drop").toBeGreaterThan(0);
    expect(overlap(landed.above, landed.base), "the dropped slab rests on the tower").toBeGreaterThan(0);

    expect(pageErrors, "no unhandled throw").toEqual([]);
    expect(consoleErrors, "no console error").toEqual([]);
  });
}
