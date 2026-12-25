import { leadsByEmail } from "./support/db";
import { expect, test } from "./support/test";

const DESCRIPTION = "A booking app for a small chain of clinics in two cities.";

test("the project brief validates each step, keeps the draft, and reaches the code step", async ({
  page,
}) => {
  const email = `e2e.brief.${Date.now()}@example.com`;
  await page.goto("/start");
  const proceed = page.getByRole("button", { name: "Continue" });

  // Step 1: Continue waits for at least one service, and says so beside the button.
  await expect(proceed).toBeDisabled();
  await expect(proceed).toHaveAccessibleDescription("Choose at least one service.");
  await expect(page.getByText("Choose at least one service.")).toBeVisible();
  await page.locator("label", { has: page.locator("input[value=app-development]") }).click();
  await page.locator("label", { has: page.locator("input[value=whatsapp-bot]") }).click();
  await expect(proceed).toBeEnabled();
  await expect(page.getByText("Choose at least one service.")).toHaveCount(0);
  await proceed.click();

  // Step 2: too short a description, or a web address with no real host, is held back.
  const description = page.getByLabel(/Describe what you want built/);
  await description.fill("An app.");
  await expect(proceed).toBeDisabled();
  await expect(proceed).toHaveAccessibleDescription(
    "Write at least 40 characters so we understand the project.",
  );
  await description.fill(DESCRIPTION);
  await page.getByLabel(/Existing website/).fill("example");
  await expect(proceed).toBeDisabled();
  await expect(proceed).toHaveAccessibleDescription(
    "Enter a web address, for example example.com.",
  );
  await page.getByLabel(/Existing website/).fill("example.com");

  // A refresh keeps the draft (sessionStorage); Back keeps earlier answers.
  await page.reload();
  await expect(page.getByLabel(/Describe what you want built/)).toHaveValue(DESCRIPTION);
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("input[value=whatsapp-bot]")).toBeChecked();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: budget and timeline.
  await expect(proceed).toHaveAccessibleDescription(
    "Choose a budget range, or Not sure yet. Choose a timeline.",
  );
  await page.getByText("Not sure yet", { exact: true }).click();
  await expect(proceed).toHaveAccessibleDescription("Choose a timeline.");
  await page.getByText("Exploring", { exact: true }).click();
  // Step 4 fetches its form token when it appears, and the server refuses a submission that
  // arrives less than 3 s after the token was issued. Wait for the token itself, so a slow token
  // request can't eat into the wait below (that made this test flaky on a cold server).
  const token = page.waitForResponse((response) => response.url().endsWith("/api/v1/forms/token"));
  await page.getByRole("button", { name: "Continue" }).click();
  await token;

  // Step 4: details, then submit.
  await page.getByLabel("Name").fill("Test Lead Two");
  await page.getByLabel("Work email").fill(email);
  await page.waitForTimeout(3_200);
  await page.getByRole("button", { name: "Send and verify" }).click();

  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const leads = await leadsByEmail(email);
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({ status: "pending_verification", source: "brief" });
});

test("on a phone the floating buttons stay off the brief's choices after each Continue", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(195, 420);
  await page.goto("/start");
  const call = page.getByRole("link", { name: "Call us", exact: true });
  await expect(call.locator("..")).toHaveAttribute("data-ready", "");
  const proceed = page.getByRole("button", { name: "Continue" });

  /** Reads down until Continue is near the top, so the next step's heading is above the screen. */
  async function readDownToContinue() {
    for (let step = 0; step < 20; step++) {
      const box = await proceed.boundingBox();
      if (box && box.y < 160) return;
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(50);
    }
  }

  // Each Continue focuses the next step's heading, and that scrolls the page up. It is not
  // the reader scrolling up, so the buttons must stay away from the fields and choices.
  for (const [next, choose] of [
    [
      "About the project",
      () => page.locator("label", { has: page.locator("input[value=web-development]") }).click(),
    ],
    ["Budget and timing", () => page.getByLabel(/Describe what you want built/).fill(DESCRIPTION)],
  ] as const) {
    await choose();
    await readDownToContinue();
    const before = await page.evaluate(() => window.scrollY);
    await proceed.click();
    await expect(page.getByRole("heading", { level: 2, name: next })).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before);
    await page.waitForTimeout(400);
    await expect(call).not.toBeInViewport();
  }
  // On the budget step the choices run to the right edge, under where the buttons rest.
  await expect(page.getByText("Not sure yet", { exact: true })).toBeInViewport();
  await expect(call).not.toBeInViewport();
});
