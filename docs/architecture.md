# Architecture

## Layers

```text
src/
  app/          routes only: pages, layouts, route handlers, metadata files
  components/   UI. Never imports src/server or a feature repository
    ui/         the kit (Button, Field, Dialog, Table, ...)
    layout/     header, mega menu, mobile menu, grid backdrop, footer
    sections/   page sections built from content
    forms/      contact form, project brief, verification step
    three/      the service page 3D panels (client only)
    admin/      admin screens
  features/     business logic per domain: schema, service, repository, actions
    leads/  verification/  notifications/  admin/  case-studies/  maintenance/
  server/       infrastructure: database client and schema, email, rate limiter, auth, request helpers
  lib/          framework-free helpers: Result, AppError, logger, http envelope, dates, SEO
  config/       env (validated), flags, site facts, public env for the browser
  content/      all copy, typed
  stores/       the two Zustand stores
  hooks/        browser hooks shared by components
```

Dependency direction is one way: `app` uses `components` and `features`; `features` use `server` and `lib`; `server` uses `lib`; nothing imports `app`. ESLint enforces the important edges: components cannot import `@/server/*` or `@/features/*/repository`, nothing imports with `../../`, and only `src/config/env.ts` and `src/config/public-env.ts` read `process.env`.

Inside a feature:

| File            | Role                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `schema.ts`     | Zod schemas. Shared with the browser ones use `zod/mini` to keep client bundles small               |
| `repository.ts` | The only code that touches the database. Every query is wrapped in `try/catch` and returns `Result` |
| `service.ts`    | Business rules. Returns `Result<T, AppError>`; throws only for programmer errors                    |
| `actions.ts`    | Server actions for the admin, each wrapped in `withAction` and guarded by `requireAdmin()`          |

Route handlers in `src/app/api/v1` stay thin: origin check, rate limit, parse, call the service, map the `Result` with `ok()`/`fail()`/`toResponse()` from `src/lib/http.ts`. `withHandler` assigns the request ID, catches anything unexpected once, logs it, and answers `INTERNAL` with the ID.

## A lead, end to end

1. The visitor opens `/contact` or `/start`. The page is static HTML from the build. The form hydrates after the page and fetches a form token (`GET /api/v1/forms/token`, an HMAC-signed timestamp).
2. Submit: `POST /api/v1/leads`. The handler checks the `Origin`, parses the body, and calls `submitLead`, which checks the token age (at least 3 seconds, at most 2 hours), the honeypot (a filled honeypot gets a fake success and nothing is stored), Turnstile when configured, and the rate limits (5 per hour per IP, 3 per hour per email). Then, in one transaction, it inserts the lead (`pending_verification`), a verification row (the code stored only as an HMAC), and a `created` event, and emails the code. If that email fails, the lead is kept and the answer says `codeSent: false`: the code step offers Resend, a `verification_send_failed` event is recorded, and the team is alerted after the response. An address the provider refuses outright is answered as a validation error on the email field instead.
3. The visitor types the code: `POST /api/v1/leads/verify`. A correct code, in one transaction that locks the lead row, marks the verification consumed and the lead `new` with `email_verified_at`, writes a `verified` event, and responds. A repeat (double submit, retry) answers success without writing again; a lead the team already moved out of verification answers `409 CONFLICT`. After the response, `after()` sends the client their confirmation email and dispatches team notifications.
4. Dispatch (`src/features/notifications/dispatch.ts`) writes the in-app notification, sends every enabled channel with `Promise.allSettled`, and records one delivery row and one `notification_sent` or `notification_failed` event per channel. A failing channel never affects the others or the visitor, and the channels still go out if the in-app row cannot be stored.
5. The team sees the lead in `/admin`, changes its status (optimistic UI, a `status_changed` event, and a notification), and adds notes (`note_added` events).
6. The daily cron (`/api/v1/cron/cleanup`) deletes leads never verified after 7 days (30 when their code email failed), spent verifications after a day, and rate-limit rows after 24 hours, then lists admin uploads in Vercel Blob that nothing in the database references (it deletes them only with `BLOB_CLEANUP_DELETE=1` in production; see [api.md](api.md#get-or-post-apiv1croncleanup)).

## Admin and authentication

- Auth.js with the Resend provider sends magic links through the app's own email client, so the console transport works in development. The `signIn` callback rejects any address not in `ADMIN_EMAILS`, so no user row is ever created for it. Sessions live in the database for 7 days.
- `src/proxy.ts` (the Next.js 16 replacement for middleware) is an optimistic check: no session cookie under `/admin` means a redirect to `/admin/login?next=...`. It also removes this site's cookies from every other path it runs for (analytics and the demo websites, in any letter case on Vercel, where the matcher ignores case) before they are forwarded; see `docs/decisions/0002-security-headers.md`.
- The real check is `requireAdmin()`, which reads the session from the database and re-checks the allowlist. It runs in the admin layout, at the top of every admin page (layouts and pages render in parallel, so a layout check alone would not stop a page from reading data), and in every admin server action. It is memoized per request with React `cache`.
- The blog and clients editors write through route handlers under `/api/v1/blog` and `/api/v1/clients` (see [api.md](api.md)). Each JSON route is wrapped in `withHandler` and starts with `adminWriteError` (`src/features/admin/api.ts`): the `Origin` check, then `getAdmin()`. Ids are checked as UUIDs first, so a malformed one is a 404 rather than a database error, and every error leaves through `fail()`. The two image upload routes are multipart and do their own checks.

## 3D: CSS on the home page, WebGL models on inner pages

The final light design ([decisions/0014-final-light-3d-design.md](decisions/0014-final-light-3d-design.md)) keeps WebGL off the home page entirely. Its 3D is CSS: the hero orbit (`Orbit3D`, a CSS cube with a tilted ring of service links, drawn by `orbit-math.ts` in a 1000-unit space so the first frame is server-rendered in container units), the tilting service scenes (`TiltScene`), the code editor rig, and the tool sphere (`TagSphere`). Each runs on the shared frame loop (`components/motion/frame.ts`) only while on screen and the tab is visible, and holds a still frame under reduced motion.

Every inner page has one procedural R3F model in its header (`components/three/models`), named in `models/keys.ts` so pages pick one without importing three:

- `WebGLModel` shows the model's still SVG (`ModelStill`) until the visitor first scrolls, moves the pointer, or presses a key (`useSceneIntent`) and the panel is near the viewport. Only then does `useQuality` probe WebGL and pick a tier, and only then is the 3D chunk (three, fiber, drei, and the models, through `ModelCanvas`) fetched. The canvas fades in over the still once its first frame is drawn. A visitor who never interacts sees the still drawing, which keeps WebGL out of every page-load measurement.
- Phones and tablets (narrower than 768 px, or touch first: `STILL_ONLY_QUERY` in `useSceneIntent`, checked at each interaction, so a window widened later gets its 3D) keep the still drawing for good and never download three.js. The clients ring (`ClientsScene3D`) shows its cards in the scene's box, out of the tab order, until the ring is live: on phones for good, on desktops until the first interaction. The legal pages render the still drawing in the same panel without `WebGLModel`: their models never moved.
- `ModelCanvas` renders on demand: 30 frames per second while the panel is on screen, one frame otherwise. Models animate through `useModelFrame`, which clamps the time step and, under reduced motion or for the static legal models, poses each model at time 0.
- Colours come from the CSS tokens (`readModelPalette`), re-read on the `themechange` event the theme toggle dispatches, so a model follows the theme without remounting.
- Any error inside a model drops the page to tier `none` (the still stays) through `SceneErrorBoundary`; a lost WebGL context does the same.

## Analytics and the cookie banner

PostHog (`src/lib/analytics.ts`) loads after the page, when the browser is idle, and only its slim build with the analytics extensions (`src/lib/posthog-client.ts`): autocapture and page views, heatmaps, dead clicks, and web vitals. The session recorder extension (`src/lib/posthog-recorder.ts`) is handed to PostHog only for a visitor who has accepted cookies, and only then does PostHog fetch the recording library itself, through `/gwr`.

The cookie banner is in the server HTML, hidden. An inline script in the root layout's `<head>` (`src/lib/consent-script.ts`) reads the choice PostHog stored and sets `data-consent` on `<html>` before first paint: `ask` shows the banner in the first paint, `granted` and `denied` keep it hidden, and no attribute (analytics off, Do Not Track, Global Privacy Control) means there is nothing to ask. Until the banner has hydrated, the same script catches a tap on Accept or Decline and hides the banner; the client applies it once hydrated. A choice made before PostHog has loaded is kept and applied once it has, and nothing is sent before then; if another tab stored a different choice meanwhile, a Decline wins (an early Decline is written where PostHog reads it before it starts). Shown seconds later, after PostHog had loaded, the banner was the largest paint on a phone and so the page's LCP.

## Cache Components rules

`cacheComponents: true` makes every route static by default and requires anything request-specific to sit inside `<Suspense>`.

- The marketing layout exports `ensureStatic = "navigation"`, so the build fails if a marketing page reads cookies, headers, search params, or the current time outside a boundary. All marketing pages are built from `src/content` and `src/config`.
- Request-specific UI (the admin, the login page's `searchParams`) renders inside `<Suspense>` with a skeleton fallback.
- Code that is random or time-based at request time calls `await connection()` first (for example `getAdmin`, because Auth.js draws a random CSRF token inside `auth()`).
- `generateStaticParams` must return at least one entry. `/work/[slug]` returns the placeholder slug `none` (which renders the 404 page) while no case study is published.
- Route handlers that answer per request call `connection()` before their work (done once in `withHandler`).
- Server actions call `refresh()` from `next/cache` after a mutation so the admin shows fresh data.

## Security in brief

Headers are static and set in `next.config.ts` ([decisions/0002-security-headers.md](decisions/0002-security-headers.md)). Inputs are validated with Zod at every boundary. Mutating public endpoints check the `Origin`. Rate limits are keyed by a SHA-256 of the IP with a daily salt, so raw IPs are never stored. Codes and form tokens are HMACs with `VERIFICATION_PEPPER`. Secrets are compared with `timingSafeEqual`. Logs mask client emails and never contain codes, tokens, or bodies.

`getClientIp` takes the first address in `x-forwarded-for`, which Vercel sets. Behind another proxy, confirm it overwrites that header rather than appending to a value the client sent.

## Error tracking

`src/instrumentation.ts` exports Next's `onRequestError` hook, which runs for every error the server catches in a page render, a route handler, a server action, or the proxy. `src/server/request-errors.ts` turns each one into one structured log line (`"message":"Server request failed"`, level `error`) with the method, the path without its query string, the route file (`routePath`), the route type, the error name, its digest, and the first 200 characters of its message, with email addresses masked. It never records headers, cookies, the query string, or the body. In Vercel's runtime logs, filter on that message or on level Error. Errors that `withHandler` catches in an API route, and failures a service returns as a `Result` (such as `EMAIL_ERROR`), are logged where they happen (with the request ID) and do not reach this hook, so they are in the logs but send no alert.

Alerts are optional: set `ERROR_ALERT_WEBHOOK_URL` (Production only, or Production and Preview, since the alert names the host and environment) to a Slack incoming webhook, or to a Discord channel webhook with `/slack` added to the end of its URL. Each alert is a short `{ "text": ... }` message with the same fields as the log line, plus the deployment host, the environment, and the short commit SHA. It is throttled to one per route every 5 minutes per server instance; errors held back in that window are counted in the next alert. The post has a 3 second timeout and never throws: a webhook that is down only adds a warning line (`Error alert not delivered`) to the log. Text taken from the request is escaped so it cannot mention `@everyone` or `<!channel>`.

Vercel keeps runtime logs only for a short time. For longer retention, add a log drain in Vercel (Project, Settings, Log Drains) to any provider that accepts them; the JSON lines need no parsing rules.

## Decisions and their reasons

Each has a short record in [decisions/](decisions/).

- Drizzle over Prisma ([0003](decisions/0003-drizzle-over-prisma.md)): SQL-shaped queries, no engine binary, small serverless cold starts, migrations as plain SQL.
- Zustand over React context ([0004](decisions/0004-zustand-over-context.md)): the render loop reads scroll progress with `getState()` without re-rendering React; the brief draft persists to sessionStorage in a few lines.
- Content in code over a CMS ([0005](decisions/0005-content-in-code.md)): typed, reviewed in pull requests, static at build, no extra service. A CMS can come later behind the same types.
- Auth.js magic links ([0006](decisions/0006-authjs-magic-link.md)): a handful of team members, no passwords to manage, database sessions that can be revoked.
- Resend ([0007](decisions/0007-resend.md)): simple API, react-email templates, domain verification with SPF, DKIM, and DMARC.
- No smooth scroll library ([0008](decisions/0008-no-smooth-scroll.md)): native scrolling stays fast and accessible; the scene damps progress itself.
