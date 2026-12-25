import type { Instrumentation } from "next";
import { logger, maskEmail } from "@/lib/logger";

type OnRequestError = Instrumentation.onRequestError;
type ErrorRequest = Parameters<OnRequestError>[1];
type ErrorContext = Parameters<OnRequestError>[2];

/**
 * What is kept about a failed request: the path without its query string, the
 * route, and the error's name, digest and a short message. Never headers, cookies,
 * the query string or the body.
 */
export type RequestErrorSummary = {
  method: string;
  path: string;
  routePath: string;
  routeType: string;
  errorName: string;
  digest?: string;
  errorMessage: string;
};

const PATH_MAX = 120;
const MESSAGE_MAX = 200;
const EMAIL = /[^\s@<>()[\]"'`,;:]+@[^\s@<>()[\]"'`,;:]+\.[a-z]{2,}/gi;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

/** The pathname alone: Next passes the request URL, query string included. */
function pathOnly(path: string): string {
  try {
    return new URL(path, "http://localhost").pathname;
  } catch {
    return path.split(/[?#]/)[0] ?? "";
  }
}

function describeError(error: unknown): { name: string; message: string; digest?: string } {
  const raw =
    typeof error === "object" && error !== null && "digest" in error ? error.digest : undefined;
  const digest = typeof raw === "string" || typeof raw === "number" ? String(raw) : undefined;
  if (error instanceof Error) return { name: error.name, message: error.message, digest };
  let message = "";
  try {
    message = String(error);
  } catch {
    // An object without a string form; the name is enough.
  }
  return { name: typeof error, message, digest };
}

export function summarizeRequestError(
  error: unknown,
  request: Pick<ErrorRequest, "path" | "method">,
  context: Pick<ErrorContext, "routePath" | "routeType">,
): RequestErrorSummary {
  const { name, message, digest } = describeError(error);
  return {
    method: request.method,
    path: clip(pathOnly(request.path).replace(EMAIL, maskEmail), PATH_MAX),
    routePath: context.routePath,
    routeType: context.routeType,
    errorName: clip(name, 60),
    digest,
    errorMessage: clip(message.replace(EMAIL, maskEmail), MESSAGE_MAX),
  };
}

/**
 * Slack reads <...> as links and mentions, and Discord pings on @everyone and @here,
 * so text that came from a request (the path, the error message) is escaped, and a
 * zero-width space breaks up those mention words.
 */
function chatSafe(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@(everyone|here|channel)/gi, "@\u200b$1");
}

function alertText(summary: RequestErrorSummary, source: string, suppressed: number): string {
  const digest = summary.digest ? ` (digest ${summary.digest})` : "";
  const lines = [
    `Server error on ${source}`,
    `${summary.method} ${summary.path} (${summary.routeType} ${summary.routePath})`,
    `${summary.errorName}${digest}: ${summary.errorMessage || "no message"}`,
  ];
  if (suppressed > 0) lines.push(`${suppressed} more on this route since the last alert.`);
  return chatSafe(lines.join("\n"));
}

/** Never throws: a webhook that is down or slow only costs a warning line. */
async function postAlert(url: string, text: string, timeoutMs: number): Promise<void> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    if (!response.ok) logger.warn("Error alert not delivered", { status: response.status });
  } catch (error) {
    logger.warn("Error alert not delivered", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

type ReporterOptions = {
  /** A Slack incoming webhook, or a Discord webhook URL ending in /slack. Unset: log only. */
  webhookUrl?: string;
  /** Where the error happened, shown in the alert, e.g. "getwithus.in, production, 1a2b3c4". */
  source: string;
  /** At most one alert per route in this window, per server instance. */
  intervalMs?: number;
  timeoutMs?: number;
  now?: () => number;
};

const MAX_TRACKED_ROUTES = 200;

/**
 * Builds the onRequestError hook (src/instrumentation.ts): every server error writes
 * one structured log line, and, when a webhook is set, a short alert is posted, at
 * most once per route per interval. Later errors on that route are counted and
 * reported with the next alert.
 */
export function createRequestErrorReporter(options: ReporterOptions): OnRequestError {
  const intervalMs = options.intervalMs ?? 5 * 60_000;
  const timeoutMs = options.timeoutMs ?? 3000;
  const now = options.now ?? Date.now;
  const lastAlert = new Map<string, { at: number; suppressed: number }>();

  /** The number of alerts held back since the last one, or null to hold this one back too. */
  function claimAlert(route: string): number | null {
    const time = now();
    const previous = lastAlert.get(route);
    if (previous && time - previous.at < intervalMs) {
      previous.suppressed += 1;
      return null;
    }
    if (!previous && lastAlert.size >= MAX_TRACKED_ROUTES) lastAlert.clear();
    lastAlert.set(route, { at: time, suppressed: 0 });
    return previous?.suppressed ?? 0;
  }

  return async (error, request, context) => {
    try {
      const summary = summarizeRequestError(error, request, context);
      logger.error("Server request failed", {
        ...summary,
        routerKind: context.routerKind,
        renderSource: context.renderSource,
        revalidateReason: context.revalidateReason,
      });
      if (!options.webhookUrl) return;
      const suppressed = claimAlert(`${summary.routeType} ${summary.routePath}`);
      if (suppressed === null) return;
      await postAlert(
        options.webhookUrl,
        alertText(summary, options.source, suppressed),
        timeoutMs,
      );
    } catch {
      // Reporting must never add a second failure to the first.
    }
  };
}
