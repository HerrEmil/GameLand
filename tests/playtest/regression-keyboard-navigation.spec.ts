import { test, expect, type Page } from "@playwright/test";

// Regression: the game could not be played with a keyboard alone.
//
// 1. The splash screen had no control at all. "Click to continue" was a span
//    with a click listener on the screen, so Tab found nothing and no key
//    moved on: a keyboard player never reached the menu.
//    Fix: the prompt is a real <button>. Its click bubbles to the same
//    listener, so a click anywhere still continues.
//
// 2. A keyboard player could open a game and never leave it. Every game
//    listens for keys on `document` and calls preventDefault() on its game
//    keys without looking at where the key was pressed. With the game's own
//    BACK button focused, that cancelled the click a button makes from Enter
//    or Space. BACK is the only control on a game screen, and it was dead for
//    Enter in 10 of the 13 games and for Space in all 13: 23 of 26 checks.
//    Fix: scripts/game.js keeps Enter and Space away from the games' handlers
//    while a button has focus, so the button's own activation runs. Every
//    other key still reaches the game, and with nothing focused the games get
//    Enter and Space as before.
//
// The games are read from the menu, so a new game is covered without touching
// this file. Each fix was proven to fail on the tree before it (23 soft
// failures for BACK) and to pass after it.

async function reachMainMenu(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.locator("#splash-screen").click();
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
}

// Open a game the way a keyboard player does: Enter on its focused menu button.
async function openByKeyboard(page: Page, name: string): Promise<void> {
  await page.locator(`#main-menu button[name="${name}"]`).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(`#${name}`)).toHaveClass(/active/);
  // The menu button that had focus is hidden now, so the browser hands focus
  // back to the page. Tab starts from there.
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body), {
      message: `${name}: focus returns to the page once the menu is hidden`,
    })
    .toBe(true);
}

async function backToMenu(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).carny.game.showScreen("main-menu"));
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
}

for (const key of ["Enter", "Space"]) {
  test(`the splash screen continues with Tab then ${key}`, async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#splash-screen")).toHaveClass(/active/);
    await page.keyboard.press("Tab");
    await expect(page.locator("#splash-screen button"), "Tab focuses the continue button").toBeFocused();
    await page.keyboard.press(key);
    await expect(page.locator("#main-menu"), `${key} continues to the menu`).toHaveClass(/active/);
  });
}

test("a whole visit works without a pointer", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // Splash -> menu.
  await page.goto("/");
  await expect(page.locator("#splash-screen")).toHaveClass(/active/);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-menu")).toHaveClass(/active/);

  // Tab along the menu to 2048 and open it.
  const target = page.locator('#main-menu button[name="tile-2048"]');
  for (let i = 0; i < 30 && !(await target.evaluate((b) => b === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#tile-2048")).toHaveClass(/active/);

  // Play: the opening ArrowLeft always merges the two seeded tiles.
  const readHi = () => page.evaluate(() => Number(localStorage.getItem("gameland.hi.tile-2048") || 0));
  for (let i = 0; i < 20 && (await readHi()) < 1; i++) {
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(140);
  }
  const best = await readHi();
  expect(best, "the keyboard scored").toBeGreaterThan(0);

  // Leave the game with Tab then Enter.
  await page.keyboard.press("Tab");
  await expect(page.locator("#tile-2048 button", { hasText: "BACK" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-menu")).toHaveClass(/active/);

  // Open HIGH SCORES, read the score, and come back with Space.
  const scores = page.locator('#main-menu button[name="high-scores"]');
  for (let i = 0; i < 30 && !(await scores.evaluate((b) => b === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(scores).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#high-scores")).toHaveClass(/active/);
  await expect(page.locator("#high-scores .hs-list li")).toContainText(["2048"]);
  await expect(page.locator("#high-scores .hs-score").first()).toHaveText(String(best));
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body))
    .toBe(true);
  await page.keyboard.press("Tab");
  await expect(page.locator("#high-scores button", { hasText: "BACK" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("#main-menu")).toHaveClass(/active/);

  expect(consoleErrors, "no console error").toEqual([]);
  expect(pageErrors, "no unhandled throw").toEqual([]);
});

test("BACK is reachable by Tab and works with Enter and Space in every game", async ({ page }) => {
  test.setTimeout(120_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await reachMainMenu(page);
  const games = await page
    .locator("#games-menu button:not([disabled])")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("name") as string));
  expect(games.length, "the menu lists the games").toBeGreaterThanOrEqual(13);

  for (const name of games) {
    for (const key of ["Enter", "Space"]) {
      await test.step(`${name}: ${key} on BACK`, async () => {
        await openByKeyboard(page, name);

        // One Tab reaches BACK: it is the first control on the game screen.
        const back = page.locator(`#${name} button`, { hasText: "BACK" });
        await page.keyboard.press("Tab");
        await expect(back, `${name}: Tab focuses BACK`).toBeFocused();

        await page.keyboard.press(key);
        await expect
          .soft(page.locator("#main-menu"), `${name}: ${key} on BACK returns to the menu`)
          .toHaveClass(/active/, { timeout: 1500 });
        await expect
          .soft(page.locator(`#${name}`), `${name}: ${key} on BACK leaves the game`)
          .not.toHaveClass(/active/, { timeout: 1500 });

        // Recover for the next check whether or not this one passed.
        await backToMenu(page);
      });
    }
  }

  expect(consoleErrors, "no console error").toEqual([]);
  expect(pageErrors, "no unhandled throw").toEqual([]);
});

test("BACK is the only Tab stop on a game screen", async ({ page }) => {
  // Astro Drift draws four on-screen thrust and fire pads for touch. They only
  // answer pointer input, so a keyboard player who tabbed onto one had a
  // focused control that did nothing. Keeping them out of the Tab order leaves
  // BACK as the one stop, as in the other games.
  await reachMainMenu(page);
  const games = await page
    .locator("#games-menu button:not([disabled])")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("name") as string));

  for (const name of games) {
    await openByKeyboard(page, name);
    await page.keyboard.press("Tab");
    await expect(page.locator(`#${name} button`, { hasText: "BACK" })).toBeFocused();
    await page.keyboard.press("Tab");
    const next = await page.evaluate(() => {
      const a = document.activeElement;
      return a && a !== document.body ? `${a.nodeName} "${(a.textContent || "").trim()}"` : "page";
    });
    expect.soft(next, `${name}: the Tab after BACK leaves the game's controls`).toBe("page");
    await backToMenu(page);
  }
});

test("game keys still reach the game while BACK has focus", async ({ page }) => {
  // The guard is narrow on purpose: only Enter and Space belong to a focused
  // button. 2048 seeds two 2-tiles side by side, so ArrowLeft always merges
  // them and banks a score. That must still happen with BACK focused.
  await reachMainMenu(page);
  await openByKeyboard(page, "tile-2048");
  await page.keyboard.press("Tab");
  await expect(page.locator("#tile-2048 button", { hasText: "BACK" })).toBeFocused();

  const readHi = () => page.evaluate(() => Number(localStorage.getItem("gameland.hi.tile-2048") || 0));
  let hi = 0;
  for (let i = 0; i < 20 && hi < 1; i++) {
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(140);
    hi = await readHi();
  }
  expect(hi, "an arrow key moved the board and scored with BACK focused").toBeGreaterThan(0);
  await expect(page.locator("#tile-2048"), "the arrow key did not leave the game").toHaveClass(/active/);
});

test("Enter and Space still play the game when no button has focus", async ({ page }) => {
  // Tetra spawns its first piece on open, so one Space hard-drops it and banks
  // the drop distance. With focus on the page, the guard must not take the key.
  await reachMainMenu(page);
  await openByKeyboard(page, "tetra");
  const readHi = () => page.evaluate(() => Number(localStorage.getItem("gameland.hi.tetra") || 0));
  expect(await readHi()).toBe(0);
  await page.keyboard.press("Space");
  await expect.poll(readHi, { message: "Space hard-dropped the opening piece" }).toBeGreaterThan(0);
  await expect(page.locator("#tetra")).toHaveClass(/active/);
});
