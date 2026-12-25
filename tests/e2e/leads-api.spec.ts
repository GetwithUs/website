import { createHmac, randomUUID } from "node:crypto";
import type { APIRequestContext, APIResponse } from "@playwright/test";
import postgres from "postgres";
import { createAdminSession, resetRateLimits } from "./support/db";
import { baseUrl, databaseUrl, serverEnv } from "./support/env";
import { expect, test } from "./support/test";

/*
 * Lead integrity against the real server and database: verifying twice, verifying a
 * lead the team already handled, verify and resend racing (locks), integration
 * retries, and the cleanup keeping a lead whose code email failed. Rows are written
 * directly, like support/db.ts does.
 */

const sql = postgres(databaseUrl, { max: 2, prepare: false, onnotice: () => undefined });
test.afterAll(async () => {
  await sql.end();
});

const CODE = "042517";

/** A lead awaiting verification with an active code, `CODE`, as the form would leave it. */
async function insertPendingLead(
  options: {
    status?: string;
    daysOld?: number;
    codeEmailFailed?: boolean;
    /** How long ago the code was sent; past 60 seconds a resend is allowed. */
    codeAgeSeconds?: number;
  } = {},
): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `e2e.${id.slice(0, 8)}@example.com`;
  const createdAt = new Date(Date.now() - (options.daysOld ?? 0) * 24 * 60 * 60 * 1000);
  await sql`
    insert into leads (id, source, status, name, email, services, message, created_at, updated_at)
    values (${id}, 'contact', ${options.status ?? "pending_verification"}, 'E2E Pending Lead',
      ${email}, '["web-development"]'::jsonb,
      'We need a new marketing site that our team can edit.', ${createdAt}, ${createdAt})
  `;
  const codeHash = createHmac("sha256", serverEnv.VERIFICATION_PEPPER).update(CODE).digest("hex");
  await sql`
    insert into email_verifications (lead_id, code_hash, expires_at, created_at)
    values (${id}, ${codeHash}, now() + interval '10 minutes',
      now() - make_interval(secs => ${options.codeAgeSeconds ?? 0}))
  `;
  if (options.codeEmailFailed) {
    await sql`
      insert into lead_events (lead_id, type, actor, data)
      values (${id}, 'verification_send_failed', 'system', '{"error":"Provider timed out"}'::jsonb)
    `;
  }
  return { id, email };
}

async function eventTypes(leadId: string): Promise<string[]> {
  const rows = await sql<{ type: string }[]>`
    select type from lead_events where lead_id = ${leadId} order by created_at
  `;
  return rows.map((row) => row.type);
}

function verify(request: APIRequestContext, leadId: string) {
  return request.post("/api/v1/leads/verify", {
    headers: { Origin: baseUrl },
    data: { leadId, code: CODE },
  });
}

function resend(request: APIRequestContext, leadId: string) {
  return request.post("/api/v1/leads/resend", { headers: { Origin: baseUrl }, data: { leadId } });
}

/** Database sessions currently waiting for a row lock. */
async function sessionsWaitingOnLocks(): Promise<number> {
  const [row] = await sql<{ waiting: number }[]>`
    select count(*)::int as waiting from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'
  `;
  return row.waiting;
}

test.describe("lead integrity", () => {
  test("the same correct code sent several times at once confirms the lead once", async ({
    request,
  }) => {
    const lead = await insertPendingLead();
    // A double submit and retries racing each other.
    const responses = await Promise.all(Array.from({ length: 5 }, () => verify(request, lead.id)));
    for (const response of responses) {
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ ok: true, data: { verified: true } });
    }
    const [row] = await sql<{ status: string }[]>`select status from leads where id = ${lead.id}`;
    expect(row.status).toBe("new");
    expect((await eventTypes(lead.id)).filter((type) => type === "verified")).toHaveLength(1);
  });

  test("a correct code for a lead the team already moved answers 409 and writes nothing", async ({
    request,
  }) => {
    const lead = await insertPendingLead({ status: "contacted" });
    const response = await verify(request, lead.id);
    expect(response.status()).toBe(409);
    expect((await response.json()).error.code).toBe("CONFLICT");
    const [row] = await sql<{ status: string; email_verified_at: Date | null }[]>`
      select status, email_verified_at from leads where id = ${lead.id}
    `;
    expect(row).toEqual({ status: "contacted", email_verified_at: null });
    expect(await eventTypes(lead.id)).not.toContain("verified");
  });

  test("a verification waiting on a resend's code row never deadlocks with it", async ({
    request,
  }) => {
    const lead = await insertPendingLead();
    const resender = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => undefined });
    let verifying: Promise<APIResponse> | undefined;
    try {
      // A resend part-way through, taking its locks in the order that used to deadlock:
      // the earlier codes first, then the new code, whose foreign key check needs
      // FOR KEY SHARE on the lead.
      await resender.begin(async (tx) => {
        await tx`
          update email_verifications set consumed_at = now()
          where lead_id = ${lead.id} and consumed_at is null
        `;
        verifying = verify(request, lead.id);
        // The verification now holds the lead and waits for the code row held here.
        await expect.poll(sessionsWaitingOnLocks).toBeGreaterThan(0);
        // Under FOR UPDATE this waits for the verification, which waits for this
        // transaction, and Postgres aborts one of them as a deadlock.
        await tx`
          insert into email_verifications (lead_id, code_hash, expires_at)
          values (${lead.id}, 'new-code-hash', now() + interval '10 minutes')
        `;
      });
    } finally {
      await resender.end();
    }
    // The resend won; the verification finds its code consumed and changes nothing.
    const response = await verifying!;
    expect(response.status()).toBe(410);
    expect((await response.json()).error.code).toBe("VERIFICATION_EXPIRED");
    expect(await eventTypes(lead.id)).not.toContain("verified");
  });

  test("verify and resend racing never fail, and exactly one of them wins", async ({ request }) => {
    for (let round = 0; round < 10; round++) {
      await resetRateLimits();
      const lead = await insertPendingLead({ codeAgeSeconds: 120 });
      const [verified, resent] = await Promise.all([
        verify(request, lead.id),
        resend(request, lead.id),
      ]);
      const [row] = await sql<{ status: string }[]>`select status from leads where id = ${lead.id}`;
      if (row.status === "new") {
        // The verification won: the resend sees a confirmed email.
        expect([verified.status(), resent.status()]).toEqual([200, 409]);
      } else {
        // The resend won: the verification finds its code consumed or replaced.
        expect(resent.status()).toBe(200);
        expect([400, 410]).toContain(verified.status());
      }
    }
  });

  test("two resends at once send one code", async ({ request }) => {
    const lead = await insertPendingLead({ codeAgeSeconds: 120 });
    const responses = await Promise.all([resend(request, lead.id), resend(request, lead.id)]);
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 429]);
    const [codes] = await sql<{ fresh: number }[]>`
      select count(*)::int as fresh from email_verifications
      where lead_id = ${lead.id} and consumed_at is null
    `;
    expect(codes.fresh).toBe(1);
  });

  test("a resend re-checks the lead under its lock when the team moves it meanwhile", async ({
    request,
  }) => {
    const lead = await insertPendingLead({ codeAgeSeconds: 120 });
    const admin = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => undefined });
    let resending: Promise<APIResponse> | undefined;
    try {
      await admin.begin(async (tx) => {
        // A status change not yet committed: the resend's first check still sees a
        // pending lead, then waits for this row at the lock inside replaceVerification.
        await tx`update leads set status = 'contacted' where id = ${lead.id}`;
        resending = resend(request, lead.id);
        await expect.poll(sessionsWaitingOnLocks).toBeGreaterThan(0);
      });
    } finally {
      await admin.end();
    }
    const response = await resending!;
    expect(response.status()).toBe(409);
    const [codes] = await sql<{ fresh: number; total: number }[]>`
      select count(*) filter (where consumed_at is null)::int as fresh, count(*)::int as total
      from email_verifications where lead_id = ${lead.id}
    `;
    // The original code only: nothing was replaced and no email went out.
    expect(codes).toEqual({ fresh: 1, total: 1 });
    expect(await eventTypes(lead.id)).not.toContain("verification_sent");
  });

  test("no new code for a lead the team already moved", async ({ request }) => {
    const lead = await insertPendingLead({ status: "spam", codeAgeSeconds: 120 });
    const response = await resend(request, lead.id);
    expect(response.status()).toBe(409);
    expect(await eventTypes(lead.id)).not.toContain("verification_sent");
  });

  test("an integration retry with the same Idempotency-Key gets the first lead", async ({
    request,
  }) => {
    const email = `e2e.integration.${Date.now()}@example.com`;
    const send = (message: string) =>
      request.post("/api/v1/integrations/leads", {
        headers: {
          "x-api-key": serverEnv.LEADS_API_KEY,
          "Idempotency-Key": `e2e-${email}`,
        },
        data: { name: "E2E Integration", email, message, integration: "whatsapp-bot" },
      });

    // Two at once, as when a client retries while the first request is still running.
    const [first, second] = await Promise.all([
      send("Asked for a quote."),
      send("Asked for a quote."),
    ]);
    expect(first.status()).toBe(201);
    expect(second.status()).toBe(201);
    const ids = [(await first.json()).data.leadId, (await second.json()).data.leadId];
    expect(ids[0]).toBe(ids[1]);
    expect(
      [first, second].map((response) => response.headers()["idempotent-replayed"]).sort(),
    ).toEqual(["true", undefined]);
    const rows = await sql`select id from leads where email = ${email}`;
    expect(rows).toHaveLength(1);
    expect((await eventTypes(ids[0])).filter((type) => type === "created")).toHaveLength(1);

    const reused = await send("A different enquiry.");
    expect(reused.status()).toBe(409);
    expect(await sql`select id from leads where email = ${email}`).toHaveLength(1);

    const bad = await request.post("/api/v1/integrations/leads", {
      headers: { "x-api-key": serverEnv.LEADS_API_KEY, "Idempotency-Key": "two words" },
      data: { name: "E2E Integration", email },
    });
    expect(bad.status()).toBe(400);
  });

  test("the cleanup keeps an unconfirmed lead whose code email failed, for 30 days", async ({
    request,
  }) => {
    const failed = await insertPendingLead({ daysOld: 10, codeEmailFailed: true });
    const abandoned = await insertPendingLead({ daysOld: 10 });
    const expired = await insertPendingLead({ daysOld: 31, codeEmailFailed: true });

    const response = await request.post("/api/v1/cron/cleanup", {
      headers: { Authorization: `Bearer ${serverEnv.CRON_SECRET}` },
    });
    expect(response.status()).toBe(200);

    const left = await sql<{ id: string }[]>`
      select id from leads where id in ${sql([failed.id, abandoned.id, expired.id])}
    `;
    expect(left.map((row) => row.id)).toEqual([failed.id]);
  });

  test("the lead's timeline shows a code email that failed", async ({ page, context }) => {
    const lead = await insertPendingLead({ codeEmailFailed: true });
    const token = await createAdminSession();
    await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);

    await page.goto(`/admin/leads/${lead.id}`);
    await page.getByRole("tab", { name: "Timeline" }).click();
    await expect(
      page.getByText("Verification code could not be emailed: Provider timed out"),
    ).toBeVisible();
  });
});
