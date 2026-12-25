import { isSiteBlobUrl } from "@/config/blob";

/**
 * Server-only helpers for blog images in this site's Blob store (src/config/blob.ts). The
 * database keeps URLs; Blob keeps bytes. Rejecting foreign URLs here stops the admin form from
 * pointing a post at an arbitrary remote image.
 */
export function isBlogBlobUrl(url: string): boolean {
  return isSiteBlobUrl(url, "blog");
}

function blogFilePath(url: string): string | null {
  if (!isBlogBlobUrl(url)) return null;
  const parsed = new URL(url);
  const path = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  return path.startsWith("blog/") ? path : null;
}

/** Best-effort cleanup: a missing/foreign file or a Blob error must never fail a post write. */
export async function deleteBlogImage(url: string | null | undefined): Promise<void> {
  if (!url) return;
  const path = blogFilePath(url);
  if (!path) return;
  const { del } = await import("@vercel/blob");
  await del(path).catch(() => undefined);
}
