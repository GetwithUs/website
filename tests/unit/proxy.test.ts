import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { ANALYTICS_PATH } from "@/config/analytics";
import { DEMOS_PATH } from "@/config/demos";
import { config, proxy } from "@/proxy";

// How Next compiles the proxy matcher (build/analysis/get-page-static-info.js); no type declarations.
const { getMiddlewareMatchers } = createRequire(import.meta.url)(
  "next/dist/build/analysis/get-page-static-info",
) as { getMiddlewareMatchers: (matcher: unknown, nextConfig: object) => { regexp: string }[] };

describe("proxy", () => {
  it("forwards analytics requests to PostHog without this site's cookies", () => {
    const request = new NextRequest(`https://getwithus.in${ANALYTICS_PATH}/e/`, {
      method: "POST",
      headers: {
        cookie: "__Secure-authjs.session-token=secret; ph_phc_test_posthog=1",
        "x-forwarded-for": "203.0.113.9",
      },
    });
    const response = proxy(request);

    // Next.js forwards exactly the headers listed here and drops the rest (resolve-routes.js).
    const kept = response.headers.get("x-middleware-override-headers")?.split(",") ?? [];
    expect(kept).not.toContain("cookie");
    expect(response.headers.get("x-middleware-request-cookie")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-forwarded-for")).toBe("203.0.113.9");
    expect(response.headers.get("location")).toBeNull();
  });

  it("treats the bare analytics path as analytics, not as an admin page", () => {
    const response = proxy(new NextRequest(`https://getwithus.in${ANALYTICS_PATH}`));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("runs for the analytics path, whose matcher has to be written out", () => {
    expect(config.matcher).toContain(`${ANALYTICS_PATH}/:path*`);
  });

  it("forwards the demo websites without this site's cookies, so no admin session leaves", () => {
    for (const path of [
      DEMOS_PATH,
      `${DEMOS_PATH}/skincare/admin`,
      `${DEMOS_PATH}/_next/static/x.js`,
      // The demos index as an RSC file path, as the proxy sees it (Next drops the .rsc).
      `${DEMOS_PATH}.segments/_tree.segment`,
      `${DEMOS_PATH}.segments`,
    ]) {
      const response = proxy(
        new NextRequest(`https://getwithus.in${path}`, {
          headers: { cookie: "__Secure-authjs.session-token=secret; other=1" },
        }),
      );
      // Without this list Next.js would forward every original header, cookie included.
      const override = response.headers.get("x-middleware-override-headers");
      expect(override, path).not.toBeNull();
      expect(override?.split(","), path).not.toContain("cookie");
      expect(response.headers.get("x-middleware-request-cookie"), path).toBeNull();
      // Never mistaken for the admin area: the demos have their own pretend dashboard.
      expect(response.headers.get("location"), path).toBeNull();
    }
  });

  it("runs for the demos path, whose matcher has to be written out", () => {
    expect(config.matcher).toContain(`${DEMOS_PATH}/:path*`);
  });

  // Every path a rewrite in next.config.ts forwards elsewhere must run the proxy, or it would
  // leave with this site's cookies. Next extends each matcher with .json, .rsc and the segment
  // suffix itself, but not .prefetch.rsc, which the demos index rewrite also forwards.
  it("runs for every path the rewrites forward, including the demos index's RSC paths", () => {
    const matchers = getMiddlewareMatchers(config.matcher, {});
    const runs = (path: string) => matchers.some((m) => new RegExp(m.regexp).test(path));
    for (const base of [DEMOS_PATH, `${DEMOS_PATH}/skincare`]) {
      for (const suffix of ["", ".rsc", ".prefetch.rsc", ".segments/_tree.segment.rsc"]) {
        expect(runs(`${base}${suffix}`), `${base}${suffix}`).toBe(true);
      }
    }
    for (const path of [
      ANALYTICS_PATH,
      `${ANALYTICS_PATH}/e/`,
      `${ANALYTICS_PATH}/static/x.js`,
      // Vercel also forwards these RSC spellings of the analytics path to PostHog.
      `${ANALYTICS_PATH}.rsc`,
      `${ANALYTICS_PATH}.segments/_tree.segment.rsc`,
    ]) {
      expect(runs(path), path).toBe(true);
    }
  });

  // On Vercel the proxy matcher and the rewrites ignore letter case (seen on the live site:
  // /DEMOS ran the proxy and was forwarded to the demos app), so these spellings are
  // forwarded like the lowercase ones. A check by name ("/demos") used to miss them.
  it("forwards any spelling of the forwarded paths without this site's cookies", () => {
    for (const path of [
      "/DEMOS",
      "/Demos/skincare",
      "/DEMOS.segments/_tree.segment",
      "/GWR/static/array.js",
      "/Gwr/e/",
      "/gWR",
    ]) {
      const response = proxy(
        new NextRequest(`https://getwithus.in${path}`, {
          headers: { cookie: "__Secure-authjs.session-token=secret; other=1" },
        }),
      );
      const override = response.headers.get("x-middleware-override-headers");
      expect(override, path).not.toBeNull();
      expect(override?.split(","), path).not.toContain("cookie");
      expect(response.headers.get("x-middleware-request-cookie"), path).toBeNull();
      expect(response.headers.get("location"), path).toBeNull();
    }
  });

  it("keeps cookies only for the admin area spelled exactly as its routes are", () => {
    const cookie = "__Secure-authjs.session-token=secret";
    const admin = proxy(
      new NextRequest("https://getwithus.in/admin/leads", { headers: { cookie } }),
    );
    // No override list: every original header, the session cookie included, goes through.
    expect(admin.headers.get("x-middleware-override-headers")).toBeNull();

    // Another spelling is no admin page (the routes are lowercase), so it gets no cookies either.
    const shouting = proxy(
      new NextRequest("https://getwithus.in/ADMIN/leads", { headers: { cookie } }),
    );
    expect(shouting.headers.get("x-middleware-override-headers")?.split(",")).not.toContain(
      "cookie",
    );
    expect(shouting.headers.get("location")).toBeNull();
  });

  it("sends admin visitors without a session to sign in, and lets signed-in ones through", () => {
    const anonymous = proxy(new NextRequest("https://getwithus.in/admin/leads?page=2"));
    expect(anonymous.headers.get("location")).toBe(
      "https://getwithus.in/admin/login?next=%2Fadmin%2Fleads%3Fpage%3D2",
    );

    const signedIn = proxy(
      new NextRequest("https://getwithus.in/admin/leads", {
        headers: { cookie: "__Secure-authjs.session-token=secret" },
      }),
    );
    expect(signedIn.headers.get("location")).toBeNull();
    expect(signedIn.headers.get("x-middleware-next")).toBe("1");
  });
});
