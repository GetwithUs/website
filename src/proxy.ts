import { NextResponse, type NextRequest } from "next/server";

// Auth.js session cookie names: plain on http://localhost, __Secure- prefixed over HTTPS.
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/**
 * Requests this site forwards elsewhere (the rewrites in next.config.ts: analytics to
 * PostHog, the demo websites to the demos app) go without this site's cookies: the
 * browser attaches every cookie for the site, including a team member's admin session,
 * and neither needs any of them. The visitor's IP (x-forwarded-for) still goes, for
 * PostHog's cookieless count.
 */
function withoutCookies(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return NextResponse.next({ request: { headers } });
}

/** The path itself or anything below it ("/demos", "/demos/x", not "/demosx"). */
function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** The admin area: the only path this proxy runs for that this site serves itself. */
const ADMIN_PATH = "/admin";

/**
 * Two jobs, depending on the path:
 * - Forwarded paths (analytics, the demo websites) lose this site's cookies.
 * - The admin area gets an optimistic gate: requests without a session cookie go to the
 *   sign-in page with `next` set. The admin layout and every admin action still verify the
 *   session against the database (defense in depth).
 * Security headers are set for every route in next.config.ts.
 *
 * On Vercel the matcher below and the rewrites ignore letter case, but the app's own routes
 * don't: "/DEMOS" or "/Gwr/e/" run this proxy and are then forwarded like the lowercase
 * spelling (seen on the live site). Looking for
 * the forwarded paths by name would miss those spellings, so the rule goes the other way
 * round: only the admin area, spelled exactly as its routes are, keeps cookies, and every
 * other path this proxy runs for loses them. That includes the demos index as an RSC file
 * path (/demos.segments/...), which Next adds to the "/demos/:path*" matcher itself.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!isUnder(pathname, ADMIN_PATH)) return withoutCookies(request);
  if (pathname === `${ADMIN_PATH}/login`) return NextResponse.next();
  if (SESSION_COOKIES.some((name) => request.cookies.has(name))) return NextResponse.next();
  const login = new URL("/admin/login", request.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

// Matchers must be literals; "/gwr" is ANALYTICS_PATH and "/demos" is DEMOS_PATH
// (tests/unit/proxy.test.ts checks they agree, and that every forwarded path runs this proxy).
// Next adds .json, .rsc and the segment suffix to each matcher itself, so "/demos/:path*" also
// runs for /demos.rsc and /demos.segments/<segment>.segment.rsc, but not for
// /demos.prefetch.rsc, which next.config.ts forwards to the demos app too: that one is listed.
export const config = {
  matcher: ["/admin/:path*", "/gwr/:path*", "/demos/:path*", "/demos.prefetch.rsc"],
};
