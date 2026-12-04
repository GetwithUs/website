/**
 * Copy for the home page's clients section. Plain on purpose: `pnpm guard` rejects inflated
 * social-proof claims (its "fake social proof" rule), and the section must stay true with one
 * client as with fifty.
 */
export const CLIENTS_SECTION_HEADING = "Recent work";
export const CLIENTS_NAV_LABEL = "Clients";
export const CLIENTS_SECTION_SUBTEXT =
  "Projects we have delivered for real businesses. Each one shows what we built and why.";

/** The counters (clients, projects, years) appear only once this many clients are published. */
export const CLIENTS_STATS_MIN = 5;
