/** URL-safe slug from a title. Safe to import on the client and the server. */
export function slugify(title: string): string {
  // The last step: cutting at 80 can leave a hyphen at the end again, which the slug rules reject.
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** The longest slug the write schemas accept. */
const MAX_SLUG_LENGTH = 80;

/**
 * The root with "-2", "-3"... added, shortened first so the result is never longer than a slug
 * may be (a generated slug that is too long would fail its own next save).
 */
export function slugWithSuffix(root: string, suffix: number): string {
  const tail = `-${suffix}`;
  return `${root.slice(0, MAX_SLUG_LENGTH - tail.length).replace(/-+$/, "")}${tail}`;
}
