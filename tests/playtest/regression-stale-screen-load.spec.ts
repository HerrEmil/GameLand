import { test, expect, type Page } from "@playwright/test";

// Regression: a slow game could take the screen from a game chosen after it.
//
// showScreen() loads a screen's script on first use and switched screens
// whenever that load finished, with no notion of which request was the latest.
// Pick a game whose script is slow to arrive, then pick another: the second
// opens and plays, and when the first script lands it silently replaces it.
// Only a first visit can do this, because a loaded script resolves at once.
//
// Fix: scripts/game.js numbers each showScreen() call and a load that finishes
// after a newer call does nothing.
//
// Proven to fail on the pre-fix tree (the slow game ends up active) and to
// pass after it.

const SLOW = "tetra";
const CHOSEN = "snake";
const DELAY_MS = 600;

async function reachMainMenu(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
}

function activeScreens(page: Page): Promise<string[]> {
  return page.evaluate(() => Array.from(document.querySelectorAll("#game .screen.active"), (e) => e.id));
}

test("a slow first load cannot take the screen from a game chosen after it", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // Hold the slow game's script back. The build may content-hash the filename.
  let slowRequests = 0;
  await page.route(new RegExp(`/scripts/screen\\.${SLOW}[^/]*\\.js(\\?|$)`), async (route) => {
    slowRequests++;
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    await route.continue();
  });

  await reachMainMenu(page);

  // The menu stays up while the slow script is on its way, so a second choice
  // is one more click.
  await page.locator(`#main-menu button[name="${SLOW}"]`).click();
  await page.locator(`#main-menu button[name="${CHOSEN}"]`).click();
  await expect(page.locator(`#${CHOSEN}`)).toHaveClass(/active/);

  // Wait until the slow script has arrived and run, then two more frames so
  // its load handler has had every chance to switch screens.
  await page.waitForFunction((id) => !!(window as any).carny.screens[id], SLOW);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  expect(slowRequests, "the slow game's script was fetched once").toBe(1);

  expect(await activeScreens(page), "the game chosen last keeps the screen").toEqual([CHOSEN]);

  // The dropped request must not leave the slow game unreachable.
  await page.locator(`#${CHOSEN} button`, { hasText: "BACK" }).click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
  await page.locator(`#main-menu button[name="${SLOW}"]`).click();
  await expect(page.locator(`#${SLOW}`)).toHaveClass(/active/);
  expect(await activeScreens(page), "the slow game opens when chosen again").toEqual([SLOW]);

  expect(consoleErrors, "no console error").toEqual([]);
  expect(pageErrors, "no unhandled throw").toEqual([]);
});

test("a slow game still opens when nothing else is chosen", async ({ page }) => {
  // Control: the guard drops only requests that a newer one replaced.
  await page.route(new RegExp(`/scripts/screen\\.${SLOW}[^/]*\\.js(\\?|$)`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    await route.continue();
  });
  await reachMainMenu(page);
  await page.locator(`#main-menu button[name="${SLOW}"]`).click();
  await expect(page.locator(`#${SLOW}`)).toHaveClass(/active/);
  expect(await activeScreens(page)).toEqual([SLOW]);
});
