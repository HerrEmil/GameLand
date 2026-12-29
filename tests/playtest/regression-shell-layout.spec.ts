import { test, expect, devices, type Page } from "@playwright/test";

// Regression: the shell (menu and high scores) was a fixed 1024x748 board
// that only worked in a window at least that big.
//
// - On a phone the viewport meta had no width=device-width, so the browser laid
//   the page out 980 px wide and shrank it to about 40%: menu buttons 8 px tall,
//   every game's BACK button 18 px tall, and the board 44 px wider than the page.
//   On Android an old address-bar trick also made the page twice the screen's
//   height, with nothing in the lower half.
// - In a desktop window smaller than the board, the board was centred with
//   negative margins, so its top or left edge sat where no scrolling reaches:
//   at 1366x657 the first game button was off the top of the window.
// - High Scores with ten or more games ran past the board's bottom edge, where
//   the rows were dark text on the dark page.
//
// The other specs use a small desktop window as "mobile". That ignores the
// viewport meta, so these tests emulate real phones (isMobile) instead.

const GAMES = ["bear-hunt", "game2", "game3", "game4", "snake", "road-cross", "dash-run", "sky-hopper", "tile-2048", "star-blaster", "tetra", "missile-command", "astro-drift"];

type Box = { x: number; y: number; right: number; bottom: number; w: number; h: number };

function phone(name: string) {
  const { defaultBrowserType, screen, ...options } = devices[name] as Record<string, unknown>;
  return options;
}

async function boot(page: Page, scores = 0): Promise<void> {
  if (scores) {
    await page.addInitScript(([games, n]) => {
      (games as string[]).slice(0, n as number).forEach((g, i) => localStorage.setItem("gameland.hi." + g, String(1000 - i * 7)));
    }, [GAMES, scores] as const);
  }
  await page.goto("/");
  await expect(page.locator("#main-menu")).toHaveClass(/active/);
}

async function toHighScores(page: Page): Promise<void> {
  await page.locator('#main-menu button[name="high-scores"]').click();
  await expect(page.locator("#high-scores")).toHaveClass(/active/);
}

function boxes(page: Page, selector: string): Promise<Box[]> {
  return page.locator(selector).evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
  }));
}

function windowSize(page: Page) {
  return page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    pageWidth: document.documentElement.scrollWidth,
    pageHeight: document.documentElement.scrollHeight,
    scale: visualViewport ? visualViewport.scale : 1,
  }));
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
}

test.describe("in a short iPhone browser tab", () => {
  test.use({ ...phone("iPhone SE"), viewport: { width: 320, height: 460 } });

  test("play without installing and return from the last game", async ({ page }) => {
    // Chromium's phone emulation doesn't set Safari's browser-tab flag.
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: false }));
    const scripts: string[] = [];
    page.on("request", r => {
      if (/\/(asset-manifest\.json|scripts\/screen\.)/.test(r.url())) scripts.push(r.url());
    });
    await boot(page);
    expect(scripts, "opening the menu requires only the shell").toEqual([]);
    const win = await windowSize(page);
    expect(win.pageWidth).toBeLessThanOrEqual(win.width);
    await page.locator('#games-menu button[name="astro-drift"]').tap();
    await expect(page.locator("#astro-drift canvas")).toBeVisible();
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 460 });
      const pads = await boxes(page, '#astro-drift button[tabindex="-1"]');
      expect(pads).toHaveLength(4);
      let end = 0;
      for (const pad of pads) {
        expect([pad.w, pad.h]).toEqual([74, 74]);
        expect(pad.x, "each pad is clear of its neighbour").toBeGreaterThan(end);
        expect(pad.right).toBeLessThanOrEqual(width);
        end = pad.right;
      }
    }
    await page.locator("#astro-drift button", { hasText: "BACK" }).tap();
    await expect(page.locator("#main-menu")).toHaveClass(/active/);
    await expect(page.locator('#games-menu button[name="astro-drift"]')).toBeFocused();
  });
});

for (const name of ["iPhone 13", "iPhone 13 landscape", "Pixel 7"]) {
  test.describe(`on a phone (${name})`, () => {
    test.use(phone(name));

    test("the page is shown at its real size and fits the screen", async ({ page }) => {
      await boot(page);
      const win = await windowSize(page);
      expect(win.scale, "the browser shows the page unshrunk").toBe(1);
      expect(win.width, "the layout is as wide as the phone").toBe(devices[name].viewport.width);
      expect(win.pageWidth, "nothing to scroll sideways to").toBeLessThanOrEqual(win.width);
      expect(win.pageHeight, "nothing to scroll down to").toBeLessThanOrEqual(win.height);
      const [logo] = await boxes(page, "#main-menu .logo");
      expect(logo.x, "logo starts on screen").toBeGreaterThanOrEqual(0);
      expect(logo.right, "logo ends on screen").toBeLessThanOrEqual(win.width);
      expect(logo.bottom, "logo is above the fold").toBeLessThanOrEqual(win.height);
    });

    test("every menu button is finger-sized and on screen", async ({ page }) => {
      await boot(page);
      const win = await windowSize(page);
      const buttons = await boxes(page, "#main-menu button");
      expect(buttons).toHaveLength(GAMES.length + 1);
      for (const b of buttons) {
        expect(b.h, "tall enough for a finger").toBeGreaterThanOrEqual(44);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(win.width);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.bottom, "reachable without scrolling").toBeLessThanOrEqual(win.height);
      }
      expect(win.pageWidth).toBeLessThanOrEqual(win.width);
    });

    test("a tap opens a game that fills the screen, and BACK is finger-sized", async ({ page }) => {
      await boot(page);
      await page.locator('#main-menu button[name="snake"]').tap();
      await expect(page.locator("#snake")).toHaveClass(/active/);
      const win = await windowSize(page);
      expect(win.scale).toBe(1);
      const [canvas] = await boxes(page, "#snake canvas");
      expect([canvas.x, canvas.y, canvas.w, canvas.h]).toEqual([0, 0, win.width, win.height]);
      const [back] = await boxes(page, "#snake button");
      expect(back.h).toBeGreaterThanOrEqual(40);
      expect(back.bottom).toBeLessThanOrEqual(win.height);
      await page.locator("#snake button").tap();
      await expect(page.locator("#main-menu")).toHaveClass(/active/);
    });

    test("high scores: every row is on the board, and BACK stays in reach", async ({ page }) => {
      await boot(page, GAMES.length);
      await toHighScores(page);
      const win = await windowSize(page);
      expect(win.pageWidth).toBeLessThanOrEqual(win.width);
      const [back] = await boxes(page, "#high-scores .hs-back");
      expect(back.y, "BACK is on screen before any scrolling").toBeGreaterThanOrEqual(0);
      expect(back.bottom, "BACK is on screen before any scrolling").toBeLessThanOrEqual(win.height);
      const [board] = await boxes(page, "#game");
      const rows = await boxes(page, "#high-scores .hs-list li");
      expect(rows).toHaveLength(GAMES.length);
      for (const row of rows) {
        expect(row.bottom, "row lies on the board").toBeLessThanOrEqual(board.bottom + 0.5);
        expect(row.x).toBeGreaterThanOrEqual(0);
        expect(row.right).toBeLessThanOrEqual(win.width);
        expect(overlaps(row, back), "BACK does not cover a row").toBe(false);
      }

      // The list is longer than the screen: a finger dragged up it scrolls the
      // page, and the page does not log an error for every move of the finger.
      // The finger is sent as touch events, because Chromium's ready-made scroll
      // gesture sends none on Linux and so scrolls nothing there.
      const errors: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
      });
      const cdp = await page.context().newCDPSession(page);
      const x = win.width / 2, from = win.height * 0.75;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
      for (let i = 1; i <= 10; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from - i * 20 }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(() => page.evaluate(() => window.scrollY), { message: "a touch drag scrolls the list" }).toBeGreaterThan(0);
      expect(errors, "no console errors while dragging").toEqual([]);
      await page.locator("#high-scores .hs-back").tap();
      await expect(page.locator("#main-menu")).toHaveClass(/active/);
    });
  });
}

test.describe("in a laptop window shorter than the board (1366x657)", () => {
  test.use({ viewport: { width: 1366, height: 657 }, contextOptions: { screen: { width: 1366, height: 768 } } });

  test("the board starts on screen, so the first game can be clicked", async ({ page }) => {
    await boot(page);
    const [board] = await boxes(page, "#game");
    expect(board.y, "the board's top edge is not above the window").toBeGreaterThanOrEqual(0);
    const [first] = await boxes(page, "#main-menu button");
    expect(first.y, "BEAR HUNT is not cut off at the top").toBeGreaterThanOrEqual(0);
    await page.locator('#main-menu button[name="bear-hunt"]').click();
    await expect(page.locator("#bear-hunt")).toHaveClass(/active/);
  });
});

test.describe("in a small window on a big monitor (800x600)", () => {
  // The monitor is bigger than the window, as on a real desktop.
  test.use({ viewport: { width: 800, height: 600 }, contextOptions: { screen: { width: 1920, height: 1080 } } });

  test("the whole menu is on screen", async ({ page }) => {
    await boot(page);
    const win = await windowSize(page);
    expect(win.pageWidth, "nothing to scroll sideways to").toBeLessThanOrEqual(win.width);
    const [logo] = await boxes(page, "#main-menu .logo");
    expect(logo.x).toBeGreaterThanOrEqual(0);
    expect(logo.right).toBeLessThanOrEqual(win.width);
    for (const b of await boxes(page, "#main-menu button")) {
      expect(b.x, "button starts on screen").toBeGreaterThanOrEqual(0);
      expect(b.right, "button ends on screen").toBeLessThanOrEqual(win.width);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.bottom).toBeLessThanOrEqual(win.height);
    }
  });
});

test.describe("in a window bigger than the board (1280x800)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the board keeps its size and stays centred", async ({ page }) => {
    await boot(page);
    const [board] = await boxes(page, "#game");
    expect([board.x, board.y, board.w, board.h]).toEqual([128, 16, 1024, 748]);
    const [logo] = await boxes(page, "#main-menu .logo");
    expect(logo.x + logo.w / 2).toBe(board.x + board.w / 2);
    const buttons = await boxes(page, "#main-menu button");
    expect(buttons).toHaveLength(GAMES.length + 1);
    for (const b of buttons) {
      expect(b.x).toBeGreaterThanOrEqual(board.x);
      expect(b.right).toBeLessThanOrEqual(board.right);
      expect(b.y).toBeGreaterThan(logo.bottom);
      expect(b.bottom).toBeLessThanOrEqual(board.bottom);
      expect(b.h).toBeGreaterThanOrEqual(44);
    }
  });

  test("high scores: a few rows leave the board and BACK where they were", async ({ page }) => {
    await boot(page, 3);
    await toHighScores(page);
    const [board] = await boxes(page, "#game");
    expect([board.x, board.y, board.w, board.h]).toEqual([128, 16, 1024, 748]);
    const [back] = await boxes(page, "#high-scores .hs-back");
    expect([Math.round(back.x), Math.round(back.y)]).toEqual([142, 704]);
  });

  test("high scores: all thirteen rows are on the board, and BACK stays in reach", async ({ page }) => {
    await boot(page, GAMES.length);
    await toHighScores(page);
    const win = await windowSize(page);
    const [back] = await boxes(page, "#high-scores .hs-back");
    expect(back.bottom, "BACK is on screen before any scrolling").toBeLessThanOrEqual(win.height);
    const [board] = await boxes(page, "#game");
    const rows = await boxes(page, "#high-scores .hs-list li");
    expect(rows).toHaveLength(GAMES.length);
    for (const row of rows) {
      expect(row.bottom, "row lies on the board").toBeLessThanOrEqual(board.bottom + 0.5);
      expect(overlaps(row, back), "BACK does not cover a row").toBe(false);
    }
  });
});
