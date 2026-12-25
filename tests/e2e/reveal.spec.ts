import { expect, test } from "./support/test";

// Only loads pages, so CI may spread these across its machines (see a11y.spec.ts).
test.describe.configure({ mode: "parallel" });

const WAITING = '.reveal[data-enter="waiting"], [data-reveal="waiting"]';

test.beforeEach(async ({ page }) => {
  // Skip the intro splash, which would hold the page back.
  await page.addInitScript(() => sessionStorage.setItem("gwu-splash", "1"));
});

for (const path of ["/services/web-development", "/process", "/about"]) {
  // A jump straight to the end (the End key, a link to a footer anchor, a fast flick on a busy
  // phone) carries every block from below the screen to above it between two frames. They must
  // all show, not stay hidden above the reader until they scroll back.
  test(`a jump to the end of ${path} leaves no block hidden above the reader`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Below the fold they wait for the reader, as before: the last one on the page is still
    // waiting a moment after load, not shown early.
    await expect.poll(() => page.locator(WAITING).count()).toBeGreaterThan(0);
    await page.waitForTimeout(600);
    const lastState = await page.evaluate(() => {
      const all = document.querySelectorAll(".reveal, [data-reveal]");
      const last = all[all.length - 1];
      return last?.getAttribute("data-enter") ?? last?.getAttribute("data-reveal");
    });
    expect(lastState).toBe("waiting");

    await page.evaluate(async () => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await expect(page.locator(WAITING)).toHaveCount(0);
  });
}
