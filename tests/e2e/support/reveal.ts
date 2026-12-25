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
  await waitForQuietPage(page);
}

/**
 * Waits until the page stops changing: no text added or changed for a while, and no finite
 * animation or transition still running (endless ones, such as a blinking caret or a marquee,
 * don't count). The home page's terminal types its script once it scrolls into view, so on a
 * phone, where it sits lower, it was still typing during axe, and its choice chips were caught
 * half-way through fading in, which reads as low contrast. Gives up after 20 s rather than hang.
 */
async function waitForQuietPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const QUIET_MS = 800;
    const GIVE_UP_MS = 20_000;
    let lastChange = performance.now();
    const observer = new MutationObserver(() => {
      lastChange = performance.now();
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    const animating = () =>
      document.getAnimations().some((animation) => {
        const end = animation.effect?.getComputedTiming().endTime;
        return animation.playState === "running" && typeof end === "number" && Number.isFinite(end);
      });
    const started = performance.now();
    while (performance.now() - started < GIVE_UP_MS) {
      if (animating()) lastChange = performance.now();
      if (performance.now() - lastChange >= QUIET_MS) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    observer.disconnect();
  });
}
