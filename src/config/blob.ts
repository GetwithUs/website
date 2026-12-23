/**
 * The Vercel Blob store that holds the images uploaded in the admin: blog covers and
 * inline images, client logos and covers. No `@/` imports: next.config.ts loads this file
 * (the image optimizer's allowed hosts and the Content-Security-Policy), and the admin's
 * Markdown preview runs it in the browser, so it can't depend on server-only settings.
 *
 * Only this store, and only the folders the upload routes write to, are trusted. Any
 * *.public.blob.vercel-storage.com would let anyone's store through the image optimizer,
 * on this site's image quota.
 *
 * The host is not a secret: it is in every image URL on the site. If the store is ever
 * replaced, change it here (uploads made after that go to the new store's host).
 */
export const BLOB_STORE_HOST = "vufcqpv6lh1padyx.public.blob.vercel-storage.com";

/** The folders the upload routes write to, one per feature. */
export const BLOB_FOLDERS = ["blog", "clients"] as const;

export type BlobFolder = (typeof BLOB_FOLDERS)[number];

/**
 * True for an https URL of a file in this site's Blob store, in the given folder (or in any
 * of the upload folders when none is given). Nothing else is ever rendered or saved.
 */
export function isSiteBlobUrl(url: string, folder?: BlobFolder): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== BLOB_STORE_HOST) return false;
  if (parsed.port !== "" || parsed.username !== "" || parsed.password !== "") return false;
  const folders = folder ? [folder] : BLOB_FOLDERS;
  // The URL parser has already resolved any "/../", so the folder check can't be walked out of.
  return folders.some((name) => parsed.pathname.startsWith(`/${name}/`));
}
