import { env } from "@/config/env";
import { deploymentOrigin } from "@/lib/deployment";
import { createRequestErrorReporter } from "@/server/request-errors";

/**
 * Server errors in pages, route handlers, server actions and the proxy: one structured
 * log line each, and a short throttled alert when ERROR_ALERT_WEBHOOK_URL is set. See
 * "Error tracking" in docs/architecture.md.
 */
export const onRequestError = createRequestErrorReporter({
  webhookUrl: env.ERROR_ALERT_WEBHOOK_URL,
  source: [
    new URL(deploymentOrigin(env)).host,
    env.VERCEL_ENV ?? env.NODE_ENV,
    env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  ]
    .filter(Boolean)
    .join(", "),
});
