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

function slackMessage(payload: NotificationPayload) {
  return {
    text: payload.title,
    blocks: [
      { type: "header", text: { type: "plain_text", text: payload.title.slice(0, 150) } },
      {
        type: "section",
        fields: payload.details.slice(0, 10).map((detail) => ({
          type: "mrkdwn",
          text: `*${detail.label}*\n${detail.value.slice(0, 1900)}`,
        })),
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
 * message containing @everyone can never ping the channel.
 */
function discordMessage(payload: NotificationPayload) {
  const title = "Open in admin";
  let budget = DISCORD_EMBED_BUDGET - title.length;
  const fields: { name: string; value: string }[] = [];
  for (const detail of payload.details.slice(0, 25)) {
    const field = { name: detail.label.slice(0, 256), value: detail.value.slice(0, 1024) };
    budget -= field.name.length + field.value.length;
    if (budget < 0) break;
    fields.push(field);
  }
  return {
    content: payload.title.slice(0, 2000),
    allowed_mentions: { parse: [] },
    embeds: [{ title, url: payload.adminUrl, fields }],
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
