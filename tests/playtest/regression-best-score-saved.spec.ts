import { test, expect, type Page } from "@playwright/test";

// Regression: a new best could be shown on screen and never saved.
//
// Dash Run, Sky Hopper, Star Blaster and Tetra wrote a new best to
// localStorage only once it had grown by a set step since the last write (5,
// 5, 20 and 100 points) and otherwise waited for the run to end. Leaving with
// BACK, closing the tab or reloading mid-run dropped whatever sat under the
// step: the game showed BEST 17 and High Scores later said 15.
//
// Fix: these four save every new best as it happens, as Missile Command, Road
// Cross and 2048 already did. The other six games save at the end of a run, and
// when the player leaves with BACK; their own specs test that.
//
// The checks read what the player sees. Every frame the HUD draws "BEST n";
// a fillText sentinel compares that number with what is in storage at that
// moment and keeps the largest gap. Proven to fail before the fix (a gap in
// all four games) and to pass after it.

const GAMES = [
  { id: "dash-run", target: 12, start: async (page: Page) => { await page.locator("#dash-run canvas").click(); await page.keyboard.press("Space"); } },
  { id: "sky-hopper", target: 12, start: async (page: Page) => { await page.locator("#sky-hopper canvas").click(); } },
  { id: "star-blaster", target: 25, start: async (page: Page) => { await page.locator("#star-blaster canvas").click(); } },
  // Two hard drops: the second one's points sit under Tetra's old 100-point step.
  { id: "tetra", target: 40, start: async (page: Page) => { await page.keyboard.press("Space"); await page.waitForTimeout(250); await page.keyboard.press("Space"); } },
];

type Best = { shown: number; saved: number; maxLag: number };
const best = (page: Page) => page.evaluate(() => (window as any).__best as Best);

for (const g of GAMES) {
  test(`${g.id} saves a new best as soon as it shows it`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    await page.addInitScript(() => {
      const w = window as any;
      w.__best = { shown: 0, saved: 0, maxLag: 0 };
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number, number?]) {
        const m = /^BEST\s+(\d+)$/.exec(String(text));
        const screen = m && this.canvas.closest(".screen");
        if (m && screen) {
          const shown = Number(m[1]);
          const saved = Number(localStorage.getItem("gameland.hi." + screen.id) || 0);
          w.__best = { shown, saved, maxLag: Math.max(w.__best.maxLag, shown - saved) };
        }
        return original.call(this, text, ...rest);
      };
    });

    await page.goto("/");
    await expect(page.locator("#splash-screen")).toHaveClass(/active/);
    await page.locator("#splash-screen").click();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);
    await page.locator(`#main-menu button[name="${g.id}"]`).click();
    await expect(page.locator(`#${g.id}`)).toHaveClass(/active/);
    await expect(page.locator(`#${g.id} canvas`)).toBeVisible();

    await g.start(page);
    await expect
      .poll(async () => (await best(page)).shown, { timeout: 20_000, message: `${g.id}: the run set a best of at least ${g.target}` })
      .toBeGreaterThanOrEqual(g.target);

    // Leave mid-run the way a player does.
    await page.locator(`#${g.id} button`, { hasText: "BACK" }).click();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);

    const seen = await best(page);
    const stored = await page.evaluate((id) => Number(localStorage.getItem("gameland.hi." + id) || 0), g.id);
    expect(seen.maxLag, `${g.id}: the saved best never fell behind the best on screen`).toBe(0);
    expect(stored, `${g.id}: the best on screen when leaving is the best that was saved`).toBe(seen.shown);

    // High Scores shows the same number.
    await page.locator('#main-menu button[name="high-scores"]').click();
    await expect(page.locator("#high-scores")).toHaveClass(/active/);
    await expect(page.locator("#high-scores .hs-score").first()).toHaveText(String(seen.shown));

    expect(pageErrors, "no unhandled throw").toEqual([]);
  });
}
