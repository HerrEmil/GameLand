import { test, expect, type Page } from "@playwright/test";

// Regression: Snake threw the run away when the window changed size.
//
// `size()` re-derived the grid from the new viewport and, when the column or
// row count changed, called `reset()`. A live run went back to the idle prompt
// with nothing saved: Snake only writes a best at game over. Nudging a desktop
// window by 40 px (40 columns to 39) was enough, and so was turning a phone.
//
// Fix: a run keeps the grid it started with, and a resize only refits the cell
// size, as Road Cross, Tetra and 2048 already do. The next run picks a fresh
// grid for the viewport it starts in.
//
// The first fruit sits three cells ahead of the snake, so a run steered right
// eats it and then dies on the right wall, which banks a best of 1. That only
// happens if the run survived the resize. Proven to fail before the fix (the
// run is reset, nothing is banked) and to pass after it.

const HI_KEY = "gameland.hi.snake";

async function openSnake(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  await page.locator('#main-menu button[name="snake"]').click();
  await expect(page.locator("#snake")).toHaveClass(/active/);
  await expect(page.locator("#snake canvas")).toBeVisible();
}

const readHi = (page: Page) => page.evaluate((k) => Number(localStorage.getItem(k) || 0), HI_KEY);

for (const c of [
  { name: "a desktop window is nudged narrower", from: { width: 1280, height: 800 }, to: { width: 1240, height: 800 } },
  { name: "a phone turns from landscape to portrait", from: { width: 812, height: 375 }, to: { width: 375, height: 812 } },
]) {
  test(`snake keeps the run when ${c.name}`, async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

    await page.setViewportSize(c.from);
    await openSnake(page);
    await page.keyboard.press("ArrowRight");              // start the run, heading for the fruit
    await page.waitForTimeout(700);                       // three steps in: the fruit is eaten
    expect(await readHi(page), "nothing is banked while the run is alive").toBe(0);

    await page.setViewportSize(c.to);
    await expect
      .poll(() => page.evaluate(() => (document.querySelector("#snake canvas") as HTMLCanvasElement).width), {
        message: "the canvas took the new width",
      })
      .toBe(c.to.width);

    // The same run carries on to the right wall and banks its fruit there.
    await expect
      .poll(() => readHi(page), { timeout: 12_000, message: "the run survived the resize and banked its score" })
      .toBeGreaterThan(0);

    expect(pageErrors, "no unhandled throw").toEqual([]);
    expect(consoleErrors, "no console error").toEqual([]);
  });
}
