# API

Public endpoints live under `/api/v1`. Breaking changes go to `/api/v2`; `/api/v1` never changes incompatibly. Lead admin changes are server actions, not HTTP endpoints. The admin's blog and clients editors write through the [admin content endpoints](#admin-content-apiv1blog-and-apiv1clients), and the header badge reads the unread count.

## Conventions

Every response is JSON in one envelope:

```json
{ "ok": true, "data": {} }
```

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Check the highlighted fields and try again.",
    "details": {
      "fieldErrors": { "email": ["Enter a valid email address, for example name@company.com."] }
    },
    "requestId": "8d0c1c6e-3b8e-4f5e-9a51-7f2a0c1d2e3f"
  }
}
```

- Every response carries an `x-request-id` header, and every error carries the same `requestId`. Quote it when reporting a problem; the server log line has it too.
- 5xx errors never expose internal details: the message is always "Something went wrong on our side. Try again in a moment."
- Mutating endpoints (`/leads`, `/leads/verify`, `/leads/resend`, and the admin content endpoints below) require an `Origin` header that matches `NEXT_PUBLIC_SITE_URL` (or the Vercel preview URL); otherwise `403 FORBIDDEN`. In the examples below, replace the origin with your site URL.
- Rate limits are fixed windows keyed by a hash of the client IP (with a daily salt), the email, the lead, or the API key. A limited request gets `429 RATE_LIMITED` with a `Retry-After` header in seconds and `details.retryAfterSeconds`.

## Error codes

| Code                   | HTTP | When                                                                                              | Details                     |
| ---------------------- | ---- | ------------------------------------------------------------------------------------------------- | --------------------------- |
| `VALIDATION_ERROR`     | 400  | The body is not JSON or fails the schema                                                          | `fieldErrors`, `formErrors` |
| `UNAUTHORIZED`         | 401  | Missing or wrong API key, cron secret, or admin session                                           |                             |
| `FORBIDDEN`            | 403  | `Origin` missing or not the site                                                                  |                             |
| `NOT_FOUND`            | 404  | The lead does not exist or has been cleaned up ("That request has expired. Send the form again.") |                             |
| `CONFLICT`             | 409  | A new code for a confirmed email, a lead the team already handled, a reused key, or a taken slug  | `fieldErrors.slug`          |
| `RATE_LIMITED`         | 429  | Too many requests in the window, or a resend inside the 60 second cooldown                        | `retryAfterSeconds`         |
| `VERIFICATION_INVALID` | 400  | Wrong code                                                                                        | `remainingAttempts`         |
| `VERIFICATION_EXPIRED` | 410  | The code is older than 10 minutes, or there is no active code                                     |                             |
| `VERIFICATION_LOCKED`  | 423  | Five wrong attempts; request a new code                                                           |                             |
| `BOT_CHECK_FAILED`     | 400  | Form token missing, forged, younger than 3 seconds or older than 2 hours, or Turnstile failed     |                             |
| `DB_ERROR`             | 500  | The database failed                                                                               |                             |
| `EMAIL_ERROR`          | 502  | The email provider failed                                                                         |                             |
| `INTERNAL`             | 500  | Anything unexpected                                                                               |                             |

## Endpoints

| Method and path                                | Auth                                                 | Rate limit                                    |
| ---------------------------------------------- | ---------------------------------------------------- | --------------------------------------------- |
| `GET /api/v1/health`                           | none                                                 | 60 per minute per IP                          |
| `GET /api/v1/forms/token`                      | none                                                 | 30 per minute per IP                          |
| `POST /api/v1/leads`                           | Origin, form token, honeypot, Turnstile when enabled | 5 per hour per IP and 3 per hour per email    |
| `POST /api/v1/leads/verify`                    | Origin                                               | 10 per 10 minutes per IP; 5 attempts per code |
| `POST /api/v1/leads/resend`                    | Origin                                               | 60 seconds between codes, 3 per hour per lead |
| `POST /api/v1/integrations/leads`              | `x-api-key`                                          | 60 per minute per key                         |
| `GET /api/v1/admin/notifications/unread-count` | admin session cookie                                 | 120 per minute                                |
| `POST /api/v1/blog`                            | Origin, admin session cookie                         | none                                          |
| `PATCH` or `DELETE /api/v1/blog/:id`           | Origin, admin session cookie                         | none                                          |
| `POST /api/v1/clients`                         | Origin, admin session cookie                         | none                                          |
| `PUT` or `DELETE /api/v1/clients/:id`          | Origin, admin session cookie                         | none                                          |
| `PUT /api/v1/clients/:id/milestones`           | Origin, admin session cookie                         | none                                          |
| `POST /api/v1/clients/reorder`                 | Origin, admin session cookie                         | none                                          |
| `GET` or `POST /api/v1/cron/cleanup`           | `Authorization: Bearer CRON_SECRET`                  | none                                          |

### GET /api/v1/health

Liveness plus `select 1` against the database. `503` with `"status": "degraded"` when the database does not answer.

```sh
curl -s https://example.com/api/v1/health
```

```json
{ "ok": true, "data": { "status": "ok", "version": "a1b2c3d", "db": true } }
```

`version` is the first seven characters of the deployed commit, or `development` locally.

### GET /api/v1/forms/token

A signed timestamp. The forms fetch one on mount and send it back with the submission; the server rejects tokens younger than 3 seconds or older than 2 hours.

```sh
curl -s https://example.com/api/v1/forms/token
```

```json
{ "ok": true, "data": { "token": "1793457482676.6f1c0e9b4a..." } }
```

### POST /api/v1/leads

Creates a lead awaiting verification and emails a 6-digit code. `source` selects the shape: `contact` or `brief`.

If the code email fails, the lead is still stored and the answer is still `201`, with `codeSent: false`. The code step then says the email did not go out and offers Resend (if the delayed email does arrive, its code still works). A `verification_send_failed` event goes on the lead's timeline, the team is alerted (at most once a day per lead; see [notifications.md](notifications.md)), and the cleanup keeps the lead for 30 days instead of 7.

The exception is a definite refusal of the address itself: the SMTP server refuses the recipient at RCPT TO with a permanent destination status (`5.1.1`, `5.1.2`, `5.1.3`, `5.1.6` or `5.1.10`, and no mention of the sender), or Resend answers `422 validation_error` about the `to` field. That is the visitor's to fix, like a typo, so the answer is `400 VALIDATION_ERROR` with `fieldErrors.email` ("We could not deliver email to this address. Check it for typos, or use a different email."). A `verification_address_refused` event with the server's reply goes on the lead's timeline as a trace, nobody is alerted, and the lead is cleaned up after 7 days like any unconfirmed one; a made-up domain therefore cannot put a bot's text in front of the team. Any other failure counts as a failed code email: timeouts, the provider being down, our own settings, a policy refusal such as "relaying denied", and sender statuses (`5.1.0`, `5.1.7`, `5.1.8`), which mean our From address or relay is wrong.

The email is sent with an idempotency key for that lead and code (Resend only; SMTP has no such feature), so a repeated send of the same code is delivered only once.

Contact body:

| Field            | Type                   | Rules                                                                                                                                              |
| ---------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`         | `"contact"`            |                                                                                                                                                    |
| `name`           | string                 | 1 to 120 characters                                                                                                                                |
| `email`          | string                 | valid email, trimmed and lowercased                                                                                                                |
| `company`        | string, optional       | up to 120                                                                                                                                          |
| `services`       | string array, optional | service slugs: `web-development`, `app-development`, `agentic-automation`, `whatsapp-bot`, `calling-agent`, `digital-marketing`, `custom-software` |
| `message`        | string                 | 20 to 2,000 characters                                                                                                                             |
| `formToken`      | string                 | from `/forms/token`                                                                                                                                |
| `website`        | string, optional       | the honeypot; people never fill it                                                                                                                 |
| `turnstileToken` | string, optional       | required when Turnstile is enabled                                                                                                                 |
| `utm`            | object, optional       | UTM parameters captured on landing                                                                                                                 |

Brief body: `source: "brief"`, `services` (at least one), `description` (40 to 3,000 characters), `existingUrl` (optional; a bare domain gets `https://`), `budgetRange` (`range-1` to `range-4` or `not-sure`), `timeline` (`asap`, `1-3-months`, `3-6-months`, `exploring`), `name`, `email`, `company`, `phone` (optional, digits, spaces, and `+`), `referral` (optional), and the same bot fields.

```sh
TOKEN=$(curl -s https://example.com/api/v1/forms/token | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.token')
sleep 3
curl -s -X POST https://example.com/api/v1/leads \
  -H 'Origin: https://example.com' -H 'Content-Type: application/json' \
  -d "{\"source\":\"contact\",\"name\":\"Jane Doe\",\"email\":\"jane@example.com\",\"message\":\"We need a new marketing site with a CMS.\",\"formToken\":\"$TOKEN\"}"
```

`201`:

```json
{
  "ok": true,
  "data": {
    "leadId": "1a0155ee-2fa3-4e62-9c80-cb197bed85d3",
    "email": "jane@example.com",
    "resendAvailableAt": "2026-10-31T10:01:00.000Z",
    "codeSent": true
  }
}
```

A filled honeypot gets the same `201` shape with a random `leadId`, and nothing is stored or sent.

Errors: `403 FORBIDDEN`, `400 VALIDATION_ERROR` (also for an address the email provider refused), `400 BOT_CHECK_FAILED`, `429 RATE_LIMITED`, `500 DB_ERROR`.

### POST /api/v1/leads/verify

```sh
curl -s -X POST https://example.com/api/v1/leads/verify \
  -H 'Origin: https://example.com' -H 'Content-Type: application/json' \
  -d '{"leadId":"1a0155ee-2fa3-4e62-9c80-cb197bed85d3","code":"042517"}'
```

```json
{ "ok": true, "data": { "verified": true } }
```

On success the lead becomes `new`; the client confirmation email and the team notifications are sent after the response. Verifying an already-verified lead answers the same success and sends nothing again, also when two requests arrive at once (a double submit or a retry): the lead row is locked, so only one of them confirms it and writes the `verified` event.

If the team already moved the lead out of "Awaiting verification" (for example to Spam or Contacted), a correct code answers `409 CONFLICT` ("Our team already has this request, so there is nothing more to confirm.") and changes nothing.

Wrong code, `400`:

```json
{
  "ok": false,
  "error": {
    "code": "VERIFICATION_INVALID",
    "message": "That code is not correct. Check the email and try again.",
    "details": { "remainingAttempts": 4 },
    "requestId": "..."
  }
}
```

Other errors: `410 VERIFICATION_EXPIRED` (also when a newer code replaced this one while it was being checked), `423 VERIFICATION_LOCKED`, `409 CONFLICT`, `404 NOT_FOUND`, `429 RATE_LIMITED`, `403 FORBIDDEN`.

### POST /api/v1/leads/resend

Issues a new code and invalidates the previous one. The cooldown and the lead's status are checked again under a lock on the lead while the code is replaced, so two requests at once cannot both get a code, and a verification racing a resend never deadlocks with it.

```sh
curl -s -X POST https://example.com/api/v1/leads/resend \
  -H 'Origin: https://example.com' -H 'Content-Type: application/json' \
  -d '{"leadId":"1a0155ee-2fa3-4e62-9c80-cb197bed85d3"}'
```

```json
{ "ok": true, "data": { "resendAvailableAt": "2026-10-31T10:02:00.000Z" } }
```

Errors: `429 RATE_LIMITED` with `Retry-After` inside the 60 second cooldown or past 3 an hour, `409 CONFLICT` when the email is already confirmed or the team already moved the lead out of "Awaiting verification", `400 VALIDATION_ERROR` when the provider refused the address, `502 EMAIL_ERROR` when the email fails otherwise (recorded on the lead, and the team is alerted at most once a day per lead), `404 NOT_FOUND`, `403 FORBIDDEN`.

### POST /api/v1/integrations/leads

For the agency's own systems (for example its WhatsApp bot). Creates a lead that is already verified (`source: "api"`) and notifies the team; no client email is sent. Disabled unless `LEADS_API_KEY` is set.

Send an `Idempotency-Key` header (1 to 255 visible ASCII characters; a new UUID per lead is ideal) so a retry is safe. A database that is waking up can take 5 to 15 seconds, so a client may time out and retry a request that actually succeeded. A request whose key was already used gets the first answer again (`201`, the same `leadId`, and an `Idempotent-Replayed: true` header): no second lead and no second team alert, also when the retry arrives while the first request is still running. The same key with a different lead is refused with `409 CONFLICT`, so a client bug cannot silently drop a lead. Keys are stored with the lead (unique), and do not expire. Without the header every request creates a lead.

| Field                     | Type                   | Rules                                            |
| ------------------------- | ---------------------- | ------------------------------------------------ |
| `name`                    | string                 | 1 to 120                                         |
| `email`                   | string                 | valid email                                      |
| `company`, `phone`        | string, optional       | as above                                         |
| `services`                | string array, optional | service slugs                                    |
| `message`                 | string, optional       | up to 2,000                                      |
| `budgetRange`, `timeline` | string, optional       | free text up to 120                              |
| `integration`             | string, optional       | which system sent it, for example `whatsapp-bot` |

```sh
curl -s -X POST https://example.com/api/v1/integrations/leads \
  -H "x-api-key: $LEADS_API_KEY" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name":"Jane Doe","email":"jane@example.com","services":["whatsapp-bot"],"message":"Asked for a quote on WhatsApp.","integration":"whatsapp-bot"}'
```

`201`:

```json
{ "ok": true, "data": { "leadId": "5b8f3e1a-6c2d-4a7b-9e0f-1d2c3b4a5e6f" } }
```

Errors: `401 UNAUTHORIZED`, `400 VALIDATION_ERROR` (also for a malformed `Idempotency-Key`), `409 CONFLICT` (the key belongs to a different lead), `429 RATE_LIMITED`, `500 DB_ERROR`.

### GET /api/v1/admin/notifications/unread-count

Used by the admin header badge every 30 seconds. Needs the admin session cookie; answers `401 UNAUTHORIZED` otherwise.

```json
{ "ok": true, "data": { "count": 3 } }
```

### Admin content: /api/v1/blog and /api/v1/clients

The admin's blog and clients editors. Every route in this section needs the admin session cookie (`401 UNAUTHORIZED` otherwise) and the site's `Origin` (`403 FORBIDDEN`). The two image upload routes (`/blog/upload`, `/clients/upload`) are not part of this envelope API and do their own checks. An `:id` that is not a UUID answers `404 NOT_FOUND` before any query, the same as an id that does not exist. Success answers `{ "ok": true, "data": { "post": {...} } }` or `{ "client": {...} }`; deletes answer `{ "deleted": true }`.

- `POST /api/v1/blog` creates a post (`title` required); `PATCH /api/v1/blog/:id` changes any fields; `DELETE` removes it and its cover image. Publishing stamps `publishedAt` once.
- `POST /api/v1/clients` creates a client (`name` required); `PUT /api/v1/clients/:id` changes any fields; `DELETE` removes it and its images.
- `PUT /api/v1/clients/:id/milestones` replaces the client's whole timeline (up to 20 rows, each with a non-empty `title`) in one transaction. A rejected list changes nothing and answers `400 VALIDATION_ERROR` with `fieldErrors` keyed by row index (`"0"`, `"1"`...). A client deleted while its timeline is being saved answers `404 NOT_FOUND`.
- `POST /api/v1/clients/reorder` with `{ "id": "...", "swapWith": "..." }` swaps two clients (the admin table's move up and move down pass the row next to it, or, for the first and last rows of a page, the client just beyond the page). Every client is then numbered 0, 1, 2... in display order. The public site and the admin list share one order: `displayOrder`, then oldest first.

Slugs: a slug the admin sends is kept exactly. If another post (or client) already has it, the answer is `409 CONFLICT` with the message in `details.fieldErrors.slug`, on create and on update, and nothing is written; the editors show it under the slug field. Only a create without a slug gets a generated one, made from the title (or name) with `-2`, `-3`... added when needed; if parallel creates race for the same generated slug, the loser takes the next suffix.

`displayOrder` on a client create or update is a position, 0 first: the client is moved there and every client is numbered 0, 1, 2... again, so a typed number never ties with another client. Without it a create goes last and an update leaves the order alone. A delete numbers the rest again, so no gap is left. Creates, typed positions, reorders and deletes take one lock, so they run one after another. The admin shows places counted from 1 (the clients table's Place column, the form's "Currently N"), and the form sends the place the admin types minus one, only when the field is filled in.

```json
{
  "ok": false,
  "error": {
    "code": "CONFLICT",
    "message": "Another client already uses this slug. Choose a different one.",
    "details": {
      "fieldErrors": { "slug": ["Another client already uses this slug. Choose a different one."] }
    },
    "requestId": "..."
  }
}
```

### GET or POST /api/v1/cron/cleanup

Vercel Cron calls it daily at 03:00 UTC (`vercel.json`) with `GET` and the bearer token; `POST` is accepted for manual runs. Deletes leads never verified after 7 days (30 days when their code email failed, so the team can still reply), consumed or expired verifications older than a day, and rate-limit rows older than 24 hours.

It then looks for orphaned images in Vercel Blob: uploads under `blog/` and `clients/`, older than 7 days, named the way the upload routes name them (`<uuid>.<ext>`), whose UUID appears in no file name anywhere in the database. Every row of every table is read once as text, so covers, logos, and images inside blog or case-study Markdown all count, and only the matches leave the database. A file with any other name (put there by hand) is never swept, and a database without the blog and client tables is treated as a failed check. By default it only lists them in the log and in `orphanBlobs.orphans`. It deletes them only when `BLOB_CLEANUP_DELETE=1` is set on the production deployment (never on previews or locally, which may share the Blob store with another database), at most 50 a run, and deletes nothing if the database check fails or finds no upload referenced anywhere (an empty or swapped database). `orphanBlobs` is `null` without `BLOB_READ_WRITE_TOKEN` or when the Blob sweep failed (logged; the rest of the cleanup still counts).

```sh
curl -s -X POST https://example.com/api/v1/cron/cleanup -H "Authorization: Bearer $CRON_SECRET"
```

```json
{
  "ok": true,
  "data": {
    "leads": 2,
    "verifications": 5,
    "rateLimits": 140,
    "orphanBlobs": {
      "mode": "report",
      "candidates": 12,
      "orphans": ["blog/3f6c2a7e-0d1b-4a8e-9c55-2b1f0e7d4a10.jpg"],
      "deleted": 0
    }
  }
}
```

Errors: `401 UNAUTHORIZED`, `500 DB_ERROR`.

## Auth.js routes

`/api/auth/*` belongs to Auth.js (sign-in callback, sign-out, session). Nothing outside the admin uses it.
