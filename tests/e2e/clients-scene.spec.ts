import AxeBuilder from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { createAdminSession } from "./support/db";
import { baseUrl } from "./support/env";
import { expect, test } from "./support/test";

/*
 * The clients ring needs four published clients. They are created the way the admin
 * creates them (through the admin API, which expires the caches) and deleted again, so
 * the specs that follow see the site as before.
 */
const headers = { origin: baseUrl };
const NAMES = ["Acme Dental", "Riverside Bakery", "Zen Yoga Studio", "Matasree Masale"];

let ids: string[] = [];

async function createClients(request: APIRequestContext): Promise<void> {
  const stamp = Date.now();
  ids = [];
  for (const [index, name] of NAMES.entries()) {
    const response = await request.post("/api/v1/clients", {
      headers,
      data: {
        name,
        slug: `e2e-ring-${stamp}-${index}`,
        industry: "Retail",
        tagline: "A test client for the ring",
        status: "published",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    ids.push(((await response.json()) as { client: { id: string } }).client.id);
  }
}

test.beforeEach(async ({ context, page }) => {
  const token = await createAdminSession();
  await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);
  await createClients(page.request);
});

test.afterEach(async ({ page }) => {
  for (const id of ids) {
    const response = await page.request.delete(`/api/v1/clients/${id}`, { headers });
    expect(response.ok(), await response.text()).toBe(true);
  }
});

/** The ring's box (aria-hidden, with its own touch-action so the page still scrolls). */
const sceneBox = (page: Page) => page.locator('div[aria-hidden="true"][style*="pan-y"]');

/** Moves the pointer and scrolls for a few seconds, until the page has hydrated and seen it. */
async function keepInteracting(page: Page) {
  for (let step = 0; step < 12; step += 1) {
    await page.mouse.move(100 + (step % 2) * 200, 300);
    await page.mouse.wheel(0, step % 2 ? -200 : 200);
    await page.waitForTimeout(400);
  }
}

test("on a phone the ring's cards stay out of the tab order: axe passes on / and /clients", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/", "/clients"]) {
    await page.goto(path);
    await expect(sceneBox(page)).toContainText("Riverside Bakery");
    await page.waitForLoadState("networkidle");
    // As in a11y.spec.ts: scroll the whole page so every block is checked as a visitor sees it.
    await page.evaluate(async () => {
      const step = Math.round(window.innerHeight * 0.6);
      for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((done) => setTimeout(done, 120));
      }
      window.scrollTo(0, 0);
    });
    await expect(page.locator('.reveal[data-enter="waiting"]')).toHaveCount(0);
    await page.waitForTimeout(1200);
    await expect(sceneBox(page).locator("canvas")).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .exclude("[data-decorative]")
      .analyze();
    const summary = results.violations.map((violation) => ({
      rule: violation.id,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    }));
    expect(summary, path).toEqual([]);
  }
});

test("on a desktop the ring's box shows the cards until the first interaction, then the ring", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["/clients", "/"]) {
    await page.goto(path);
    await expect(sceneBox(page)).toContainText("Riverside Bakery");
    await expect(sceneBox(page).locator("canvas")).toHaveCount(0);
    await sceneBox(page).scrollIntoViewIfNeeded();
    await keepInteracting(page);
    await expect(sceneBox(page).locator("canvas"), path).toHaveCount(1, { timeout: 20_000 });
    await page.waitForTimeout(1500);
  }
});

test("a window opened narrow and then widened gets the ring on the next interaction", async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/clients");
  await keepInteracting(page);
  await expect(sceneBox(page).locator("canvas")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await keepInteracting(page);
  await expect(sceneBox(page).locator("canvas")).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(1500);
});
