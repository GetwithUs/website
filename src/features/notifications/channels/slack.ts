import { postJson } from "@/server/post-json";
import type { Channel, NotificationPayload } from "@/features/notifications/types";

const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com",
]);
/** /api/webhooks/<id>/<token>, optionally versioned, optionally ending in Discord's /slack. */
const DISCORD_WEBHOOK_PATH = /^(\/api(?:\/v\d+)?\/webhooks\/[^/]+\/[^/]+?)(?:\/slack)?\/?$/;

/**
 * The native webhook address when `url` is a Discord webhook, with or without the
 * Slack-compatible /slack suffix (which ignores Block Kit, so the message would
 * lose its fields and link); null for anything else.
 */
export function discordWebhookUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const path = DISCORD_WEBHOOK_PATH.exec(parsed.pathname);
  if (parsed.protocol !== "https:" || !DISCORD_HOSTS.has(parsed.hostname) || !path) return null;
  parsed.pathname = path[1];
  return parsed.href;
}

/**
 * Escapes `text` one character at a time with `escape`, stopping before the
 * result would pass `max` characters, so an escape is never cut in half and a
 * value full of escaped characters still fits the provider's limit.
 */
function escapeWithin(text: string, max: number, escape: (character: string) => string): string {
  let result = "";
  for (const character of text) {
    const piece = escape(character);
    if (result.length + piece.length > max) break;
    result += piece;
  }
  return result;
}

/**
 * Text for Slack mrkdwn. Leads write their own name, company and message, and
 * Slack reads `<!channel>` as a mention and `<url|label>` as a link, so &, < and >
 * become entities (Slack's own escaping rules).
 */
function slackText(text: string, max: number): string {
  return escapeWithin(text, max, (character) =>
    character === "&"
      ? "&amp;"
      : character === "<"
        ? "&lt;"
        : character === ">"
          ? "&gt;"
          : character,
  );
}

/**
 * Text for Discord markdown. Mentions are already off; this stops a lead's text
 * from forming masked links like [Open in admin](https://...), headings, quotes,
 * spoilers, or other formatting, by escaping each markdown character with a backslash.
 */
function discordText(text: string, max: number): string {
  return escapeWithin(text, max, (character) =>
    "\\*_~`|>[]()#".includes(character) ? `\\${character}` : character,
  );
}

/** Slack's limit for one section field. */
const SLACK_FIELD_MAX = 2000;

function slackMessage(payload: NotificationPayload) {
  return {
    text: slackText(payload.title, 3000),
    blocks: [
      // plain_text is never parsed, so the title needs no escaping here.
      { type: "header", text: { type: "plain_text", text: payload.title.slice(0, 150) } },
      // A failed code email says what to do; other kinds show only the lead's fields.
      ...(payload.kind === "lead_code_failed"
        ? [
            {
              type: "section",
              text: { type: "mrkdwn", text: slackText(payload.body, 3000), verbatim: true },
            },
          ]
        : []),
      {
        type: "section",
        fields: payload.details.slice(0, 10).map((detail) => {
          const label = `*${slackText(detail.label, 100)}*\n`;
          return {
            type: "mrkdwn",
            text: label + slackText(detail.value, SLACK_FIELD_MAX - label.length),
            // No automatic links, channel names or mentions from the text.
            verbatim: true,
          };
        }),
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Open in admin" },
            url: payload.adminUrl,
          },
        ],
      },
    ],
  };
}

/** Discord counts every character of an embed against a 6,000 limit. */
const DISCORD_EMBED_BUDGET = 5500;

/**
 * The same message as a Discord embed. Mentions are switched off, so a name or
 * message containing @everyone can never ping the channel, and the lead's text is
 * escaped so it cannot render as links or formatting.
 */
function discordMessage(payload: NotificationPayload) {
  const title = "Open in admin";
  // A failed code email says what to do; other kinds show only the lead's fields.
  const description =
    payload.kind === "lead_code_failed" ? discordText(payload.body, 1000) : undefined;
  let budget = DISCORD_EMBED_BUDGET - title.length - (description?.length ?? 0);
  const fields: { name: string; value: string }[] = [];
  for (const detail of payload.details.slice(0, 25)) {
    const field = { name: discordText(detail.label, 256), value: discordText(detail.value, 1024) };
    budget -= field.name.length + field.value.length;
    if (budget < 0) break;
    fields.push(field);
  }
  return {
    content: discordText(payload.title, 2000),
    allowed_mentions: { parse: [] },
    embeds: [{ title, url: payload.adminUrl, description, fields }],
  };
}

/**
 * Team chat through the incoming webhook in SLACK_WEBHOOK_URL. A Slack webhook
 * gets a Block Kit message: title, every field, and a button to the lead. A
 * Discord webhook gets the same content as a native Discord message.
 */
export function slackChannel(webhookUrl: string): Channel {
  const discord = discordWebhookUrl(webhookUrl);
  return {
    name: "slack",
    send: (payload) =>
      discord
        ? postJson("Discord", discord, discordMessage(payload))
        : postJson("Slack", webhookUrl, slackMessage(payload)),
  };
}
