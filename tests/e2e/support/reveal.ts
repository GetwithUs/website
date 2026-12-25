import type { Page } from "@playwright/test";
import { expect } from "./test";

/** The intro splash (src/components/splash/SplashScreen.tsx) while it is on screen. */
const SPLASH = '[aria-label="Loading GetwithUs"]';

/** Reveal blocks, RevealText headings and founder cards that have not entered yet (hidden). */
const WAITING = '.reveal[data-enter="waiting"], [data-reveal="waiting"]';

/**
 * Reveal hides blocks below the fold until they scroll into view, and axe skips
 * what it cannot see. Scrolls the whole page first so every block is checked as
 * a visitor sees it, then lets the last rise animations finish.
 */
export async function revealWholePage(page: Page): Promise<void> {
  // The intro splash plays in every new browser context and covers the page for a few seconds;
  // axe must check the page itself, not the splash.
  await expect(page.locator(SPLASH)).toHaveCount(0, { timeout: 15_000 });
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
  const quiet = await waitForQuietPage(page);
  // Not a failure by itself (axe still runs), but it explains a slow test.
  if (!quiet) console.warn(`${page.url()}: the page never stopped changing; running axe anyway`);
}

/**
 * Waits until the page stops changing: no text added or changed for a while, and no finite
 * animation or transition still running (endless ones, such as a blinking caret or a marquee,
 * don't count). The home page's terminal types its script once it scrolls into view, so on a
 * phone, where it sits lower, it was still typing during axe, and its choice chips were caught
 * half-way through fading in, which reads as low contrast. Gives up after 20 s rather than hang.
 */
async function waitForQuietPage(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    // Counted in polls rather than wall-clock time, so a long main-thread stall in the middle of
    // typing can't pass for quiet: 8 polls of 100 ms in a row with nothing changing.
    const QUIET_POLLS = 8;
    const GIVE_UP_MS = 20_000;
    let changed = false;
    const observer = new MutationObserver(() => {
      changed = true;
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    const animating = () =>
      document.getAnimations().some((animation) => {
        const end = animation.effect?.getComputedTiming().endTime;
        return animation.playState === "running" && typeof end === "number" && Number.isFinite(end);
      });
    const started = performance.now();
    let quietPolls = 0;
    while (performance.now() - started < GIVE_UP_MS) {
      await new Promise((done) => setTimeout(done, 100));
      quietPolls = changed || animating() ? 0 : quietPolls + 1;
      changed = false;
      if (quietPolls >= QUIET_POLLS) break;
    }
    observer.disconnect();
    return quietPolls >= QUIET_POLLS;
  });
}
