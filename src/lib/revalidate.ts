import { revalidateTag } from "next/cache";

/**
 * Expires every cache entry with this tag at once, for admin saves: the next visitor sees the
 * change. `revalidateTag(tag, "max")` would serve one more stale copy while refreshing in the
 * background, and a page built from a cached list could keep that stale copy until its own refresh.
 */
export function expireTag(tag: string): void {
  revalidateTag(tag, { expire: 0 });
}

/**
 * Whether a write changes what the public site shows: the item was published before it or is
 * published after it. Saving a draft changes nothing public, and the blog tag reaches every page
 * through the header's Blog link, so draft saves must not expire it.
 */
export function touchesPublicSite(before?: string | null, after?: string | null): boolean {
  return before === "published" || after === "published";
}
