import { revalidateTag } from "next/cache";

/**
 * Expires every cache entry with this tag at once, for admin saves: the next visitor sees the
 * change. `revalidateTag(tag, "max")` would serve one more stale copy while refreshing in the
 * background, and a page built from a cached list could keep that stale copy until its own refresh.
 */
export function expireTag(tag: string): void {
  revalidateTag(tag, { expire: 0 });
}
