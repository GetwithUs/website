# 0002. Security headers in next.config.ts, with a static CSP

Date: 2026-10-31 (demo websites added 2026-11-20)

## Context

Spec section 16 asks for security headers from either `src/proxy.ts` or `headers()` in `next.config.ts`, and for a Content-Security-Policy that prefers a nonce if the installed Next.js supports it cleanly.

The bundled Next.js 16.4 guide (`content-security-policy.md`) says a nonce must be generated per request, which forces every page to render dynamically, and that a nonce-based CSP is incompatible with the static shell that `cacheComponents` produces. Section 8.3 of the spec requires the marketing pages to be fully static.

## Decision

- All security headers are set once, for every path, in `headers()` in `next.config.ts`. `src/proxy.ts` handles only the admin redirect, and removes cookies from every request it sees outside the admin area before it is forwarded (analytics to PostHog, the demo websites to the demos app). It keeps cookies only for `/admin` spelled exactly, never by recognising the forwarded paths by name: on Vercel the matcher and the rewrites ignore letter case, so `/DEMOS` or `/Gwr/e/` are forwarded too. (With `next start` or `next dev` the rewrites still ignore case but the matcher does not, so locally `/DEMOS` reaches `DEMOS_ORIGIN` with cookies; that only matters on a developer's own machine.)
- The CSP is static. `script-src` is `'self' 'unsafe-inline'`, because Next.js emits inline scripts for the React Server Components payload and there is no nonce to attach to them. `'unsafe-eval'` is added in development only, because React uses `eval` for dev tooling.
- Third-party origins are added only when their feature flag is on: Cloudflare Turnstile (`script-src`, `connect-src`, `frame-src`). PostHog needs none: its script and data go through `/gwr` on this origin (rewrites in `next.config.ts`).
- `frame-src` is `'none'` unless Turnstile is on. `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
- `img-src 'self' data: blob:` and `worker-src 'self' blob:` cover anything the 3D scene creates at runtime. The only remote images are the admin's uploads, so `img-src` and `images.remotePatterns` allow just this site's own Vercel Blob stores (production, plus the store of the configured token, so a development store works without the production token) and their two upload folders (`src/config/blob.ts`), not every `*.public.blob.vercel-storage.com`, which would let anyone's store through the image optimizer on this site's quota. Uploads are checked by their first bytes (JPEG, PNG or WebP; no SVG, which can carry script).
- `upgrade-insecure-requests` is added only when `NEXT_PUBLIC_SITE_URL` is HTTPS, so `next dev` and `next start` on plain-HTTP localhost keep working.
- The demo websites at `/demos` come from a separate app (repo `GetwithUs/demos`) through rewrites (Next.js multi-zones; `src/config/demos.ts`). That app sends this site's headers (CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS) minus two things it does not need: the Turnstile sources, and `upgrade-insecure-requests`, which protects nothing there (it loads every file from its own origin by relative URL) and broke `/demos` through this site running on plain HTTP. Both sets reach the browser on `/demos`, and which copy of a header wins depends on the platform (with `next dev` or `next start`, the demos app's headers replace same-named ones set here), so they must allow the same things; `tests/security-headers.test.ts` in the demos repo pins its side. `src/proxy.ts` removes this site's cookies from `/demos` requests before they are forwarded, as it does for analytics.

## Consequences

- Marketing pages stay static and cacheable at the edge.
- `'unsafe-inline'` for scripts weakens XSS protection compared with a nonce. The site renders no user-generated HTML, React escapes all output, and `dangerouslySetInnerHTML` is used only for JSON-LD built from typed objects with `<` escaped and for the small inline scripts in the root layout's `<head>` (theme, splash, and the cookie choice in `src/lib/consent-script.ts`), fixed strings built at build time with no visitor input. That keeps the practical risk low.
- The demos run as this origin, which we accept to keep them at getwithus.in/demos instead of a subdomain. Their scripts could call this site's API and admin routes with a visitor's session attached (the cookie is HttpOnly, so it can be used but not read) and read this origin's sessionStorage in the same tab, including the brief draft. This is contained by giving the demos repo the same controls as this one (a protected `main`: pull requests with passing checks, no force-push), no third-party scripts and a self-only CSP. Revisit, and move them to `demos.getwithus.in`, if the demos ever load third-party code or are built outside the team.
- The rewrite target is Vercel's automatic address for the demos project, not a domain we own. Deleting or renaming that project, or removing the address from it, while the rewrites exist would let someone else claim it and serve pages at `/demos`. `src/config/demos.ts` carries this warning; remove the rewrites first.
- When Next.js supports hashes or SRI for the static shell without breaking inline scripts, revisit this decision. The experimental `sri` option exists but cannot cover dynamically generated scripts.
