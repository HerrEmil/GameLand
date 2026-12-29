import { test, expect } from "@playwright/test";

// A button without a matching script used to trigger a silent 404.
// Every menu entry must now open a real screen and offer a way back.
const IMPLEMENTED_TARGETS = ["bear-hunt", "game2", "game3", "game4", "snake", "road-cross", "dash-run", "sky-hopper", "tile-2048", "star-blaster", "tetra", "missile-command", "astro-drift", "high-scores"];

function isScreenScript(url: string): boolean {
  return /\/scripts\/screen\.[^/]+\.js(\?|$)/.test(url);
}

test("no main-menu button triggers a missing-screen 404 or console error", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const screenScript404s: string[] = [];

  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("response", (r) => {
    if (r.status() >= 400 && isScreenScript(r.url())) {
      screenScript404s.push(`${r.status()} ${r.url()}`);
    }
  });
  page.on("requestfailed", (r) => {
    if (isScreenScript(r.url())) screenScript404s.push(`FAILED ${r.url()}`);
  });

  await page.goto("/");
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  const buttons = page.locator("#main-menu button");
  const names = await buttons.evaluateAll(els => els.map(el => el.getAttribute("name")));
  expect(names).toEqual(IMPLEMENTED_TARGETS);

  for (const name of IMPLEMENTED_TARGETS) {
    const button = page.locator(`#main-menu button[name="${name}"]`);
    await expect(button).toBeEnabled();
    await button.click();
    await expect(page.locator(`#${name}`)).toHaveClass(/active/);
    await page.locator(`#${name} button`, { hasText: "BACK" }).click();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);
    await expect(button).toBeFocused();
  }

  expect(screenScript404s, "no menu action should 404 a missing screen script").toEqual([]);
  expect(consoleErrors, "no menu action should log a console error").toEqual([]);
  expect(pageErrors, "no menu action should throw").toEqual([]);
});
