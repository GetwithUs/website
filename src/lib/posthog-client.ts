/**
 * The PostHog parts every visitor's browser downloads (dynamically imported by
 * src/lib/analytics.ts): the slim build and the analytics extensions, that is
 * autocapture and page views, heatmaps, dead clicks, and web vitals. posthog-js
 * passes these to init as __extensionClasses; its default bundle instead
 * carries every extension (surveys, feature flags, product tours, the session
 * recorder, and more), twice the size.
 */
export { default as posthog } from "posthog-js/dist/module.slim";
export { AnalyticsExtensions } from "posthog-js/dist/extension-bundles";
