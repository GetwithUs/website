/**
 * PostHog's session recorder extension, which src/lib/analytics.ts hands to
 * PostHog only for a visitor who has accepted cookies. Its few KB of code share
 * a chunk with the extensions in posthog-client.ts (both come from one
 * posthog-js file); the recording library itself is fetched by PostHog only
 * once a recording starts.
 */
export { SessionReplayExtensions } from "posthog-js/dist/extension-bundles";
