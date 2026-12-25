import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Reveal blocks, RevealText headings and founder cards that have not entered yet (hidden). */
const WAITING = '.reveal[data-enter="waiting"], [data-reveal="waiting"]';

/**
 * Reveal hides blocks below the fold until they scroll into view, and axe skips
 * what it cannot see. Scrolls the whole page first so every block is checked as
 * a visitor sees it, then lets the last rise animations finish.
 */
export async function revealWholePage(page: Page): Promise<void> {
  await page.evaluate(async (WAITING) => {
    const step = Math.round(window.innerHeight * 0.6);
    // Two animation frames at each stop guarantee a rendering update there, which is when
    // IntersectionObserver checks; a busy CI machine can otherwise skip several stops.
    const frames = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await frames();
      await new Promise((done) => setTimeout(done, 120));
    }
    // Anything still waiting (blocks and headings) is scrolled into view one by one. The
    // list is a static snapshot, so revealing one can't shift the others.
    for (const element of document.querySelectorAll(WAITING)) {
      element.scrollIntoView({ block: "center" });
      await frames();
    }
    window.scrollTo(0, 0);
  }, WAITING);
  await expect(page.locator(WAITING)).toHaveCount(0);
  await page.waitForTimeout(1200);
}
