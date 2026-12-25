import type { Page } from "@playwright/test";
import { leadsByEmail } from "./support/db";
import { expect, test } from "./support/test";

/** The server rejects submissions made less than 3 seconds after the form token was issued. */
const TOKEN_MIN_AGE_MS = 3_200;

async function fillContact(page: Page, email: string) {
  await page.getByLabel("Name").fill("Test Lead");
  await page.getByLabel("Work email").fill(email);
  await page.locator("label", { has: page.locator("input[value=web-development]") }).click();
  await page.getByLabel("Message").fill("We need a new marketing site that our team can edit.");
}

test.describe("contact form", () => {
  test("shows a message next to each invalid field", async ({ page }) => {
    await page.goto("/contact");
    await page.getByRole("button", { name: "Send and verify" }).click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await expect(page.getByText(/Enter a valid email address/)).toBeVisible();
    await expect(page.getByText(/Write at least 20 characters/)).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  });

  test("a valid submission reaches the code step and stores a pending lead", async ({ page }) => {
    const email = `e2e.contact.${Date.now()}@example.com`;
    await page.goto("/contact");
    await fillContact(page, email);
    await page.waitForTimeout(TOKEN_MIN_AGE_MS);
    await page.getByRole("button", { name: "Send and verify" }).click();

    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
    const leads = await leadsByEmail(email);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ status: "pending_verification", source: "contact" });
  });

  test("a code email that fails still reaches the code step and offers Resend", async ({
    page,
  }) => {
    const email = `e2e.nocode.${Date.now()}@example.com`;
    // The server keeps the lead and answers codeSent: false when the email provider fails;
    // the console transport never fails, so the answers are stubbed here.
    await page.route("**/api/v1/leads", (route) =>
      route.fulfill({
        status: 201,
        json: {
          ok: true,
          data: {
            leadId: "11111111-1111-4111-8111-111111111111",
            email,
            resendAvailableAt: new Date().toISOString(),
            codeSent: false,
          },
        },
      }),
    );
    await page.route("**/api/v1/leads/resend", (route) =>
      route.fulfill({
        json: {
          ok: true,
          data: { resendAvailableAt: new Date(Date.now() + 60_000).toISOString() },
        },
      }),
    );
    await page.goto("/contact");
    await fillContact(page, email);
    await page.getByRole("button", { name: "Send and verify" }).click();

    await expect(page.getByRole("heading", { name: "We could not send your code" })).toBeVisible();
    await expect(
      page.getByText(`Your message is saved, but the email with your code to ${email}`),
    ).toBeVisible();
    await page.getByRole("button", { name: "Resend code" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
    await expect(page.getByText("We sent a new code.")).toBeVisible();
  });

  test("a honeypot submission looks successful but stores nothing", async ({ page }) => {
    const email = `e2e.bot.${Date.now()}@example.com`;
    await page.goto("/contact");
    await fillContact(page, email);
    await page.locator("#website").fill("http://spam.example", { force: true });
    await page.waitForTimeout(TOKEN_MIN_AGE_MS);
    await page.getByRole("button", { name: "Send and verify" }).click();

    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    expect(await leadsByEmail(email)).toHaveLength(0);
  });
});

test("on a phone the floating buttons stay off the form when the reader scrolls back up to it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(195, 420);
  await page.goto("/contact");
  const call = page.getByRole("link", { name: "Call us", exact: true });
  await expect(call.locator("..")).toHaveAttribute("data-ready", "");
  const form = page.locator("main form").first();

  // Read past the form to the footer: the buttons slide away.
  for (let step = 0; step < 30; step++) await page.mouse.wheel(0, 400);
  await expect(call).not.toBeInViewport();
  // Scroll back up: the form comes down from the top of the screen. Until its bottom edge
  // reaches where the buttons rest (the lowest 152 px), they come back over what is below it...
  const dock = call.locator("..");
  const restTop = 844 - 152;
  let formBottom = Number.NEGATIVE_INFINITY;
  let cameBack = false;
  for (let step = 0; step < 60 && formBottom < restTop + 40; step++) {
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(120);
    const box = await form.boundingBox();
    if (box) formBottom = box.y + box.height;
    if (formBottom < restTop) cameBack ||= (await dock.getAttribute("data-away")) === null;
  }
  expect(cameBack).toBe(true);
  expect(formBottom).toBeGreaterThan(restTop + 40);
  // ...but once the form reaches where they rest, they make way for its fields.
  await expect(call).not.toBeInViewport();
  for (let step = 0; step < 4; step++) {
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(120);
    await expect(call).not.toBeInViewport();
  }
});
