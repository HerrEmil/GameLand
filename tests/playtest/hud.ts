import { expect, type Page } from "@playwright/test";

// A fillText sentinel keeps the text of the last frame. Math.random is seeded.
export async function watchHud(page: Page, key: string, best?: number): Promise<void> {
  await page.addInitScript(([key, saved]) => {
    if (saved) { localStorage.setItem(key, saved); }
    let seed = 20260717;
    Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const w = window as any;
    w.__texts = [];
    const raf = w.requestAnimationFrame.bind(w);
    w.requestAnimationFrame = (cb: FrameRequestCallback) => raf((ts: number) => { w.__texts = []; cb(ts); });
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number, number?]) {
      w.__texts.push(String(text));
      return original.call(this, text, ...rest);
    };
  }, [key, best === undefined ? "" : String(best)]);
}

export const texts = (page: Page) => page.evaluate(() => (window as any).__texts as string[]);

export async function hud(page: Page, label: "LENGTH" | "HEIGHT" | "SCORE" | "BEST"): Promise<number> {
  const text = (await texts(page)).find((t) => t.startsWith(`${label} `));
  expect(text, `the HUD shows ${label}`).toBeDefined();
  return Number(text!.slice(label.length + 1));
}
