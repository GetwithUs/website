import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lead } from "@/features/leads/types";

const repository = vi.hoisted(() => ({
  insertNotification: vi.fn(),
  recordDelivery: vi.fn(),
}));
vi.mock("@/features/notifications/repository", () => repository);

const { notifyCodeEmailFailed, notifyLeadVerified, notifyLeadStatusChanged } =
  await import("@/features/notifications/dispatch");
const { emailChannel } = await import("@/features/notifications/channels/email");
const { discordWebhookUrl, slackChannel } = await import("@/features/notifications/channels/slack");
const { whatsappChannel } = await import("@/features/notifications/channels/whatsapp");
const { dbError } = await import("@/lib/errors");

const lead: Lead = {
  id: "11111111-1111-4111-8111-111111111111",
  source: "brief",
  status: "new",
  name: "Test Lead",
  email: "test.lead@example.com",
  emailVerifiedAt: new Date("2026-10-31T10:00:00Z"),
  company: "Example Co",
  phone: null,
  services: ["app-development"],
  message: "A booking app for a small chain of clinics.",
  budgetRange: "not-sure",
  timeline: "exploring",
  existingUrl: null,
  referral: null,
  meta: {},
  createdAt: new Date("2026-10-31T09:59:00Z"),
  updatedAt: new Date("2026-10-31T10:00:00Z"),
};

const SLACK_URL = "https://hooks.slack.test/services/T000/B000/XXXX";
const whatsapp = {
  phoneNumberId: "123",
  accessToken: "token",
  to: "+15550000000",
  template: "new_lead",
};

function stubFetch(statusFor: (url: string) => number) {
  const fetchMock = vi.fn(async (url: string) => {
    const status = statusFor(url);
    // Discord answers 204 No Content, which cannot carry a body.
    return new Response(status === 204 ? null : "{}", { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  repository.insertNotification.mockImplementation(async (notification) => ({
    ok: true,
    data: { ...notification, id: "n-1", readAt: null, createdAt: new Date() },
  }));
  repository.recordDelivery.mockResolvedValue({ ok: true, data: null });
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  repository.insertNotification.mockReset();
  repository.recordDelivery.mockReset();
});

describe("notifyLeadVerified", () => {
  it("creates the in-app notification and calls every channel", async () => {
    const fetchMock = stubFetch(() => 200);
    const result = await notifyLeadVerified(lead, {
      channels: [
        emailChannel(["team@example.com"]),
        slackChannel(SLACK_URL),
        whatsappChannel(whatsapp),
      ],
    });

    expect(repository.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "lead_verified",
        title: "New project brief from Test Lead (Example Co)",
        href: `/admin/leads/${lead.id}`,
        leadId: lead.id,
      }),
    );
    expect(result.ok && result.data.deliveries).toEqual([
      { channel: "email", status: "sent" },
      { channel: "slack", status: "sent" },
      { channel: "whatsapp", status: "sent" },
    ]);
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).toContain(SLACK_URL);
    expect(urls).toContain("https://graph.facebook.com/v26.0/123/messages");
  });

  it("sends WhatsApp only as a template with name, company, services, and link", async () => {
    const fetchMock = stubFetch(() => 200);
    await notifyLeadVerified(lead, { channels: [whatsappChannel(whatsapp)] });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("new_lead");
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual([
      "Test Lead",
      "Example Co",
      "App development",
      // The deployment that took the lead (vitest.config sets NEXT_PUBLIC_SITE_URL), not the canonical site.
      `http://localhost:3000/admin/leads/${lead.id}`,
    ]);
  });

  it("keeps going when one channel fails, and records each outcome", async () => {
    stubFetch((url) => (url === SLACK_URL ? 500 : 200));
    const result = await notifyLeadVerified(lead, {
      channels: [
        emailChannel(["team@example.com"]),
        slackChannel(SLACK_URL),
        whatsappChannel(whatsapp),
      ],
    });

    expect(result.ok && result.data.deliveries).toEqual([
      { channel: "email", status: "sent" },
      { channel: "slack", status: "failed" },
      { channel: "whatsapp", status: "sent" },
    ]);
    const recorded = repository.recordDelivery.mock.calls.map(([delivery]) => delivery);
    expect(recorded).toHaveLength(3);
    expect(recorded.find((delivery) => delivery.channel === "slack")).toMatchObject({
      status: "failed",
      leadId: lead.id,
      notificationId: "n-1",
    });
    expect(recorded.find((delivery) => delivery.channel === "slack")?.error).toMatch(
      /Slack responded 500/,
    );
    expect(recorded.filter((delivery) => delivery.status === "sent")).toHaveLength(2);
  });

  it("treats a channel that throws like any other failure", async () => {
    stubFetch(() => 200);
    const exploding = {
      name: "slack" as const,
      send: async () => {
        throw new Error("network down");
      },
    };
    const result = await notifyLeadVerified(lead, {
      channels: [exploding, whatsappChannel(whatsapp)],
    });
    expect(result.ok && result.data.deliveries).toEqual([
      { channel: "slack", status: "failed" },
      { channel: "whatsapp", status: "sent" },
    ]);
  });

  it("still reaches every channel when the in-app notification cannot be stored", async () => {
    const fetchMock = stubFetch(() => 200);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    repository.insertNotification.mockResolvedValue({
      ok: false,
      error: dbError(new Error("down")),
    });
    const result = await notifyLeadVerified(lead, {
      channels: [slackChannel(SLACK_URL), whatsappChannel(whatsapp)],
    });

    expect(result.ok && result.data).toEqual({
      notificationId: null,
      deliveries: [
        { channel: "slack", status: "sent" },
        { channel: "whatsapp", status: "sent" },
      ],
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(SLACK_URL);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Without the notification row there is nothing to attach deliveries to; the lead's
    // timeline events are still attempted.
    const recorded = repository.recordDelivery.mock.calls.map(([delivery]) => delivery);
    expect(recorded).toHaveLength(2);
    expect(recorded.every((delivery) => delivery.notificationId === null)).toBe(true);
    expect(recorded[0]).toMatchObject({ leadId: lead.id, status: "sent" });
    expect(logged).toHaveBeenCalled();
  });
});

describe("notifyCodeEmailFailed", () => {
  it("alerts in-app and by email, marked unconfirmed, and never by WhatsApp", async () => {
    stubFetch(() => 200);
    const pending: Lead = { ...lead, status: "pending_verification", emailVerifiedAt: null };
    // No channels passed: the configured ones (email only in tests; Slack and WhatsApp are off).
    const result = await notifyCodeEmailFailed(pending);

    expect(repository.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "lead_code_failed",
        title: "Code email failed: project brief from Test Lead (Example Co)",
        href: `/admin/leads/${lead.id}`,
        leadId: lead.id,
      }),
    );
    expect(result.ok && result.data.deliveries).toEqual([{ channel: "email", status: "sent" }]);
    const printed = vi
      .mocked(console.info)
      .mock.calls.map(([line]) => String(line))
      .join("\n");
    expect(printed).toContain("Subject: Code email failed: project brief from Test Lead");
    expect(printed).toContain("still awaiting verification");
    expect(printed).toContain("move the lead out of Awaiting verification in the admin to keep it");
    expect(repository.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("move the lead out of Awaiting verification"),
      }),
    );
  });

  it("tells the team in Slack and Discord how to keep the lead", async () => {
    const fetchMock = stubFetch((url) => (url.includes("discord") ? 204 : 200));
    const pending: Lead = { ...lead, status: "pending_verification", emailVerifiedAt: null };
    await notifyCodeEmailFailed(pending, {
      channels: [slackChannel(SLACK_URL), slackChannel("https://discord.com/api/webhooks/1/token")],
    });
    const bodies = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(([, init]) =>
      JSON.parse(String(init.body)),
    );
    expect(bodies[0].blocks[1].text.text).toContain(
      "move the lead out of Awaiting verification in the admin to keep it",
    );
    expect(bodies[1].embeds[0].description).toContain(
      "move the lead out of Awaiting verification in the admin to keep it",
    );
  });
});

describe("Slack channel escaping", () => {
  it("turns a lead's <!channel> and <url|label> into plain text", async () => {
    const fetchMock = stubFetch(() => 200);
    await notifyLeadVerified(
      {
        ...lead,
        name: "<!channel> Jane",
        company: "Tom & Jerry",
        message: "<https://evil.example/login|Open in admin> and <@U123>",
      },
      { channels: [slackChannel(SLACK_URL)] },
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.text).toBe("New project brief from &lt;!channel&gt; Jane (Tom &amp; Jerry)");
    // The header is plain_text, which Slack never parses.
    expect(body.blocks[0].text).toEqual({
      type: "plain_text",
      text: "New project brief from <!channel> Jane (Tom & Jerry)",
    });
    const fields = body.blocks[1].fields as { type: string; text: string; verbatim: boolean }[];
    expect(fields.every((field) => field.type === "mrkdwn" && field.verbatim === true)).toBe(true);
    expect(fields.map((field) => field.text)).toEqual(
      expect.arrayContaining([
        "*Name*\n&lt;!channel&gt; Jane",
        "*Company*\nTom &amp; Jerry",
        "*Project description*\n&lt;https://evil.example/login|Open in admin&gt; and &lt;@U123&gt;",
      ]),
    );
  });

  it("keeps an escaped field within Slack's 2,000 characters", async () => {
    const fetchMock = stubFetch(() => 200);
    await notifyLeadVerified(
      { ...lead, message: "<".repeat(3000) },
      { channels: [slackChannel(SLACK_URL)] },
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const fields = JSON.parse(String(init.body)).blocks[1].fields as { text: string }[];
    const description = fields.find((field) => field.text.startsWith("*Project description*"));
    expect(description?.text.length).toBeLessThanOrEqual(2000);
    // Never half an entity at the end.
    expect(description?.text.endsWith("&lt;")).toBe(true);
  });
});

describe("Slack channel with a Discord webhook", () => {
  const DISCORD = "https://discord.com/api/webhooks/123456/abcDEF-token";

  it("recognises Discord webhook URLs, with or without the /slack suffix", () => {
    expect(discordWebhookUrl(DISCORD)).toBe(DISCORD);
    expect(discordWebhookUrl(`${DISCORD}/slack`)).toBe(DISCORD);
    expect(discordWebhookUrl(`${DISCORD}/slack?thread_id=9`)).toBe(`${DISCORD}?thread_id=9`);
    expect(discordWebhookUrl("https://discordapp.com/api/v10/webhooks/1/t")).toBe(
      "https://discordapp.com/api/v10/webhooks/1/t",
    );
    expect(discordWebhookUrl(SLACK_URL)).toBeNull();
    expect(discordWebhookUrl("https://discord.com.example.net/api/webhooks/1/t")).toBeNull();
    expect(discordWebhookUrl("http://discord.com/api/webhooks/1/t")).toBeNull();
    expect(discordWebhookUrl("not a url")).toBeNull();
  });

  it("posts a native Discord message that cannot ping the channel", async () => {
    const fetchMock = stubFetch(() => 204);
    const result = await notifyLeadVerified(
      { ...lead, name: "@everyone" },
      { channels: [slackChannel(`${DISCORD}/slack`)] },
    );
    expect(result.ok && result.data.deliveries).toEqual([{ channel: "slack", status: "sent" }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(DISCORD);
    const body = JSON.parse(String(init.body));
    // Shown without the backslashes; they only stop Discord reading markdown.
    expect(body.content).toBe("New project brief from @everyone \\(Example Co\\)");
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.blocks).toBeUndefined();
    expect(body.embeds[0]).toMatchObject({
      title: "Open in admin",
      url: `http://localhost:3000/admin/leads/${lead.id}`,
    });
    expect(body.embeds[0].fields).toContainEqual({ name: "Company", value: "Example Co" });
  });

  it("keeps a long message inside Discord's embed limits", async () => {
    const fetchMock = stubFetch(() => 204);
    await notifyLeadVerified(
      { ...lead, message: "x".repeat(3000), company: "y".repeat(120) },
      { channels: [slackChannel(DISCORD)] },
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const embed = JSON.parse(String(init.body)).embeds[0];
    const size =
      embed.title.length +
      embed.fields.reduce(
        (total: number, field: { name: string; value: string }) =>
          total + field.name.length + field.value.length,
        0,
      );
    expect(size).toBeLessThanOrEqual(6000);
    expect(embed.fields.every((field: { value: string }) => field.value.length <= 1024)).toBe(true);
  });

  it("escapes markdown in a lead's text so it cannot form links or formatting", async () => {
    const fetchMock = stubFetch(() => 204);
    await notifyLeadVerified(
      {
        ...lead,
        name: "[Open in admin](https://evil.example/login)",
        message: "# Urgent **now** ||spoiler|| > quote \\ `code` ~gone~ _x_",
      },
      { channels: [slackChannel(DISCORD)] },
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.content).toBe(
      "New project brief from \\[Open in admin\\]\\(https://evil.example/login\\) \\(Example Co\\)",
    );
    const fields = body.embeds[0].fields as { name: string; value: string }[];
    expect(fields.find((field) => field.name === "Name")?.value).toBe(
      "\\[Open in admin\\]\\(https://evil.example/login\\)",
    );
    expect(fields.find((field) => field.name === "Project description")?.value).toBe(
      "\\# Urgent \\*\\*now\\*\\* \\|\\|spoiler\\|\\| \\> quote \\\\ \\`code\\` \\~gone\\~ \\_x\\_",
    );
  });

  it("still sends Block Kit to a Slack webhook", async () => {
    const fetchMock = stubFetch(() => 200);
    await notifyLeadVerified(lead, { channels: [slackChannel(SLACK_URL)] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SLACK_URL);
    expect(JSON.parse(String(init.body)).blocks).toHaveLength(3);
  });
});

describe("notifyLeadStatusChanged", () => {
  it("sends no team email for the team's own change", async () => {
    stubFetch(() => 200);
    const result = await notifyLeadStatusChanged(lead, "new", "contacted", "admin@example.com");
    expect(result.ok && result.data.deliveries).toEqual([]);
  });

  it("describes the change with the actor", async () => {
    stubFetch(() => 200);
    await notifyLeadStatusChanged(lead, "new", "contacted", "admin@example.com", { channels: [] });
    expect(repository.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "lead_status_changed",
        title: "Test Lead: New to Contacted",
        body: "Changed by admin@example.com.",
      }),
    );
  });
});
