import fs from "node:fs";
import path from "node:path";
import { consentStorageKey } from "@/lib/consent-script";
import { expect, test } from "./support/test";

/*
 * The <head> consent script reads the cookie choice from PostHog's own storage, and an early
 * Decline is written there before PostHog starts (src/lib/consent-script.ts). This runs the
 * real posthog-js slim build the site ships, so an update that moved or reformatted that key
 * fails here instead of silently letting another tab's Accept win.
 */
const SLIM = path.join(process.cwd(), "node_modules", "posthog-js", "dist", "module.slim.js");
const TOKEN = "phc_e2e_consent_key_check";

test("posthog-js reads and writes the cookie choice where the site expects it", async ({
  page,
}) => {
  await page.route("**/__posthog-slim.mjs", (route) =>
    route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(SLIM) }),
  );
  // Nothing leaves the browser. PostHog loads some files under /gwr as scripts (its remote
  // config, config.js), so those get an empty script and the rest the JSON its API returns.
  await page.route("**/gwr/**", (route) =>
    new URL(route.request().url()).pathname.endsWith(".js")
      ? route.fulfill({ contentType: "application/javascript", body: "" })
      : route.fulfill({ status: 200, contentType: "application/json", body: '{"status":1}' }),
  );
  await page.goto("/privacy");
  await page.addScriptTag({
    type: "module",
    content: 'import posthog from "/__posthog-slim.mjs"; window.__posthogSlim = posthog;',
  });
  await page.waitForFunction(() => "__posthogSlim" in window);

  const result = await page.evaluate(
    ({ token, key }) => {
      type Slim = {
        init: (token: string, config: Record<string, unknown>) => void;
        get_explicit_consent_status: () => string;
        opt_out_capturing: () => void;
        opt_in_capturing: () => void;
      };
      const posthog = (window as unknown as { __posthogSlim: Slim }).__posthogSlim;
      // An Accept stored earlier (by this site's banner in another tab, say).
      localStorage.setItem(key, "1");
      posthog.init(token, {
        api_host: "/gwr",
        cookieless_mode: "on_reject",
        opt_out_capturing_by_default: true,
        advanced_disable_feature_flags: true,
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_surveys: true,
      });
      const readAccept = posthog.get_explicit_consent_status();
      posthog.opt_out_capturing();
      const afterDecline = localStorage.getItem(key);
      posthog.opt_in_capturing();
      const afterAccept = localStorage.getItem(key);
      // What storeDecline writes, read back by PostHog.
      localStorage.setItem(key, "0");
      const readDecline = posthog.get_explicit_consent_status();
      return { readAccept, afterDecline, afterAccept, readDecline };
    },
    { token: TOKEN, key: consentStorageKey(TOKEN) },
  );

  expect(result).toEqual({
    readAccept: "granted",
    afterDecline: "0",
    afterAccept: "1",
    readDecline: "denied",
  });
});
