import { env } from "./env";

/**
 * Which Vercel Blob stores this site trusts for images uploaded in the admin (blog covers and
 * inline images, client logos and covers). No `@/` imports: next.config.ts loads this file for
 * the image optimizer's allowed hosts and the Content-Security-Policy.
 *
 * Only these stores, and only the folders the upload routes write to, are trusted. Any
 * *.public.blob.vercel-storage.com would let anyone's store through the image optimizer, on
 * this site's image quota.
 */

/**
 * The production store. Always trusted, so live images never depend on a build-time setting.
 * Not a secret: it is in every image URL on the site.
 */
export const BLOB_STORE_HOST = "vufcqpv6lh1padyx.public.blob.vercel-storage.com";

/**
 * The store a read-write token belongs to. The token is "vercel_blob_rw_<storeId>_<secret>",
 * and @vercel/blob builds public URLs as https://<storeId>.public.blob.vercel-storage.com/...
 * (constructBlobUrl), so the host follows from the token without a separate setting.
 */
export function blobHostFromToken(token: string | undefined): string | null {
  if (!token?.startsWith("vercel_blob_rw_")) return null;
  const storeId = token.split("_")[3];
  return storeId && /^[a-z0-9]+$/i.test(storeId)
    ? `${storeId.toLowerCase()}.public.blob.vercel-storage.com`
    : null;
}

/**
 * The trusted stores: production, plus the store of the configured token when that is another
 * one (a separate development store), so local uploads work without the production token.
 *
 * Read when the module loads, so this file is server-only in practice: it reads a server
 * setting (next.config.ts loads it too, which is why it can't import "server-only"). The CSP
 * and the image optimizer's list are fixed at build time, while the URL checks run at request
 * time, so the token must be the same for the build and the running server (on Vercel it always
 * is: changing a variable needs a redeploy, which rebuilds).
 */
export const BLOB_STORE_HOSTS: readonly string[] = [
  ...new Set([BLOB_STORE_HOST, blobHostFromToken(env.BLOB_READ_WRITE_TOKEN) ?? BLOB_STORE_HOST]),
];

/** The folders the upload routes write to, one per feature. */
export const BLOB_FOLDERS = ["blog", "clients"] as const;

export type BlobFolder = (typeof BLOB_FOLDERS)[number];

/**
 * True for an https URL of a file in a trusted Blob store, in the given folder (or in any of
 * the upload folders when none is given). Nothing else is ever rendered or saved.
 */
export function isSiteBlobUrl(url: string, folder?: BlobFolder): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || !BLOB_STORE_HOSTS.includes(parsed.hostname)) return false;
  if (parsed.port !== "" || parsed.username !== "" || parsed.password !== "") return false;
  const folders = folder ? [folder] : BLOB_FOLDERS;
  // The URL parser has already resolved any "/../", so the folder check can't be walked out of.
  return folders.some((name) => parsed.pathname.startsWith(`/${name}/`));
}
