import AxeBuilder from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { createAdminSession, idBySlug } from "./support/db";
import { baseUrl } from "./support/env";
import { revealWholePage } from "./support/reveal";
import { expect, test } from "./support/test";

/*
 * The clients ring needs four published clients. They are created the way the admin
 * creates them (through the admin API, which expires the caches) and deleted again, so
 * the specs that follow see the site as before.
 */
const headers = { origin: baseUrl };
const NAMES = ["Acme Dental", "Riverside Bakery", "Zen Yoga Studio", "Matasree Masale"];

/** Slugs this test asked for; afterEach deletes every one that exists, also after a failure. */
let slugs: string[] = [];

async function createClients(request: APIRequestContext, count = NAMES.length): Promise<void> {
  const stamp = Date.now();
  for (let index = 0; index < count; index += 1) {
    const slug = `e2e-ring-${stamp}-${index}`;
    // Noted before the request, so a run that fails halfway still cleans up.
    slugs.push(slug);
    const response = await request.post("/api/v1/clients", {
      headers,
      data: {
        name: NAMES[index] ?? `Client Number ${index + 1}`,
        slug,
        industry: "Retail",
        tagline: "A test client for the ring",
        status: "published",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    const body = (await response.json()) as { data: { client: { id: string } } };
    expect(body.data.client.id).toBeTruthy();
  }
}

test.beforeEach(async ({ context }) => {
  slugs = [];
  const token = await createAdminSession();
  await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);
});

test.afterEach(async ({ page }) => {
  for (const slug of slugs) {
    const id = await idBySlug("clients", slug).catch(() => null);
    if (!id) continue;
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
  await createClients(page.request);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/", "/clients"]) {
    await page.goto(path);
    await expect(sceneBox(page)).toContainText("Riverside Bakery");
    await page.waitForLoadState("networkidle");
    await revealWholePage(page);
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
  await createClients(page.request);
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["/clients", "/"]) {
    await page.goto(path);
    await expect(sceneBox(page)).toContainText("Riverside Bakery");
    await expect(sceneBox(page).locator("canvas")).toHaveCount(0);
    const cardsHeight = await sceneBox(page).evaluate((box) => (box as HTMLElement).offsetHeight);
    await sceneBox(page).scrollIntoViewIfNeeded();
    await keepInteracting(page);
    await expect(sceneBox(page).locator("canvas"), path).toHaveCount(1, { timeout: 20_000 });
    // The ring takes the cards' space: nothing below the box moves when it comes in.
    expect(await sceneBox(page).evaluate((box) => (box as HTMLElement).offsetHeight), path).toBe(
      cardsHeight,
    );
    await page.waitForTimeout(1500);
  }
});

test("a window opened narrow and then widened gets the ring on the next interaction", async ({
  page,
}) => {
  await createClients(page.request);
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/clients");
  await keepInteracting(page);
  await expect(sceneBox(page).locator("canvas")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await keepInteracting(page);
  await expect(sceneBox(page).locator("canvas")).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(1500);
});

test("when the cards are taller than the ring, the ring comes in at their height, unstretched", async ({
  page,
}) => {
  // Twelve cards at 800 px wrap into more rows than the home ring's 380 px.
  await createClients(page.request, 12);
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto("/");
  await expect(sceneBox(page)).toContainText("Riverside Bakery");
  const cardsHeight = await sceneBox(page).evaluate((box) => (box as HTMLElement).offsetHeight);
  expect(cardsHeight).toBeGreaterThan(380);
  await sceneBox(page).scrollIntoViewIfNeeded();
  await keepInteracting(page);
  const canvas = sceneBox(page).locator("canvas");
  await expect(canvas).toHaveCount(1, { timeout: 20_000 });
  // Nothing below the box moves, and the ring keeps its own size inside it.
  expect(await sceneBox(page).evaluate((box) => (box as HTMLElement).offsetHeight)).toBe(
    cardsHeight,
  );
  expect(await canvas.evaluate((element) => element.getBoundingClientRect().height)).toBe(380);
  // A height-only resize (a toolbar shown or hidden) leaves the box alone; a new width lets it
  // fit the ring again.
  const boxHeight = () => sceneBox(page).evaluate((box) => (box as HTMLElement).offsetHeight);
  await page.setViewportSize({ width: 800, height: 700 });
  await page.waitForTimeout(500);
  expect(await boxHeight()).toBe(cardsHeight);
  await page.setViewportSize({ width: 820, height: 700 });
  await expect.poll(boxHeight).toBe(380);
  await page.waitForTimeout(1000);
});

test("when the window narrows, the live ring narrows with its box instead of being clipped", async ({
  page,
}) => {
  await createClients(page.request);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/clients");
  await expect(sceneBox(page)).toContainText("Riverside Bakery");
  await keepInteracting(page);
  const canvas = sceneBox(page).locator("canvas");
  await expect(canvas).toHaveCount(1, { timeout: 20_000 });
  await page.setViewportSize({ width: 900, height: 800 });
  const widths = () =>
    page.evaluate(() => {
      const box = document.querySelector('div[aria-hidden="true"][style*="pan-y"]')!;
      const ring = box.querySelector("canvas")!;
      return [box.clientWidth, Math.round(ring.getBoundingClientRect().width)];
    });
  // How much wider the canvas is than its box (0 once it follows the box).
  await expect
    .poll(
      async () => {
        const [box, ring] = await widths();
        return ring - box;
      },
      { timeout: 10_000 },
    )
    .toBe(0);
  const [boxWidth] = await widths();
  expect(boxWidth).toBeLessThan(900);
  // Still its own height, centred in the box.
  expect(await canvas.evaluate((element) => element.getBoundingClientRect().height)).toBe(520);
  await page.waitForTimeout(1000);
});
