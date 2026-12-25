import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./support/test";

// Every test here only loads a page and checks it (the shared fixture clears the rate-limit
// counters first, as for every spec; nothing else is written), and none depends on another, so
// CI may spread them across its machines. Each machine has its own database and still runs one
// test at a time (see playwright.config.ts and .github/workflows/ci.yml).
test.describe.configure({ mode: "parallel" });

const PAGES = [
  "/",
  "/services",
  "/services/web-development",
  "/services/agentic-automation/whatsapp-bot",
  "/process",
  "/demo-websites",
  "/about",
  "/contact",
  "/start",
  "/privacy",
  "/admin/login",
];

/*
 * Purely decorative pieces (the stack sphere's chips fade with depth) are
 * marked data-decorative and hidden from assistive technology; WCAG 1.4.3
 * exempts text that is pure decoration, so axe leaves them out. Every name
 * they show is also in the page as real text.
 */
for (const theme of ["light", "dark"] as const) {
  for (const path of PAGES) {
    test(`axe finds no WCAG 2.2 AA violations on ${path} (${theme})`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      // Reveal hides blocks below the fold until they scroll into view, and axe skips
      // what it cannot see. Scroll the whole page first so every block is checked as a
      // visitor sees it, then let the last rise animations finish.
      await page.evaluate(async () => {
        const step = Math.round(window.innerHeight * 0.6);
        for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
          window.scrollTo(0, y);
          await new Promise((done) => setTimeout(done, 120));
        }
        window.scrollTo(0, 0);
      });
      // A block whose section hydrated after that pass is still waiting below the fold: scroll
      // each one into view until none is left, then go back to the top.
      const waiting = page.locator('.reveal[data-enter="waiting"]');
      await expect(async () => {
        for (const block of await waiting.all()) await block.scrollIntoViewIfNeeded();
        await expect(waiting).toHaveCount(0, { timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(1200);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .exclude("[data-decorative]")
        .analyze();
      const summary = results.violations.map((violation) => ({
        rule: violation.id,
        impact: violation.impact,
        targets: violation.nodes.map((node) => node.target.join(" ")),
      }));
      expect(summary).toEqual([]);
    });
  }
}
