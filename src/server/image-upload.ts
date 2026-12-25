import { del, put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { type BlobFolder, isSiteBlobUrl } from "@/config/blob";
import { env } from "@/config/env";
import { getAdmin } from "@/features/admin/auth";
import { logger } from "@/lib/logger";
import { verifyOrigin } from "@/server/request";

const MAX_BYTES = 4 * 1024 * 1024;
/** Room for the multipart boundaries and headers around the file itself. */
const MAX_BODY_BYTES = MAX_BYTES + 64 * 1024;

type ImageType = { ext: "jpg" | "png" | "webp"; contentType: string };

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, i) => bytes[offset + i] === byte);

/**
 * The image type from the file's first bytes, or null for anything else. The browser's
 * `file.type` is only a guess from the file name (and anyone can send any value), so it is
 * never trusted. SVG is not accepted: it can carry script, which would run when the file is
 * opened directly from the Blob store.
 */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { ext: "jpg", contentType: "image/jpeg" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: "png", contentType: "image/png" };
  }
  // RIFF....WEBP
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { ext: "webp", contentType: "image/webp" };
  }
  return null;
}

const error = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status });

/**
 * Admin only: stores an uploaded image in this site's Blob store under `folder` and returns
 * `{ url }`; the caller saves just the URL. Errors come back as `{ error }` with a status, never
 * as an HTML error page, so the admin editors can always show the message.
 */
export async function uploadImage(request: Request, folder: BlobFolder): Promise<Response> {
  // Uploads come from the admin pages on this site; a form on another site can't send one.
  if (!verifyOrigin(request)) return error("Uploads must come from this site's admin pages.", 403);
  try {
    if (!(await getAdmin())) return error("Unauthorized", 401);
  } catch (cause) {
    logger.error("Upload: could not check the session", { error: cause });
    return error("Could not check your sign-in. Try again.", 503);
  }

  if (!env.BLOB_READ_WRITE_TOKEN) return error("BLOB_READ_WRITE_TOKEN is not configured", 503);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return error("Image must be 4 MB or smaller", 413);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return error("No file provided", 400);
  if (file.size === 0) return error("Image is empty", 400);
  if (file.size > MAX_BYTES) return error("Image must be 4 MB or smaller", 413);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) return error("Only JPEG, PNG and WebP images are allowed", 415);

  let url: string;
  try {
    const blob = await put(`${folder}/${crypto.randomUUID()}.${type.ext}`, file, {
      access: "public",
      contentType: type.contentType,
    });
    url = blob.url;
  } catch (cause) {
    logger.error("Upload: Blob store rejected the file", { folder, error: cause });
    return error("Could not store the image. Try again in a minute.", 502);
  }

  // The token's own store is always trusted (src/config/blob.ts), so this only fires when
  // @vercel/blob writes somewhere else: a token it reads differently, or OIDC with BLOB_STORE_ID,
  // which it prefers over the token. The image could then never be saved or shown, so remove it
  // and say why instead of letting the admin save fail later with a misleading message.
  if (!isSiteBlobUrl(url, folder)) {
    logger.error("Upload: the token writes to a store this site does not trust", { folder });
    await del(url).catch(() => undefined);
    return error(
      "The image store is not set up for this site. Check BLOB_READ_WRITE_TOKEN and BLOB_STORE_ID.",
      500,
    );
  }
  return NextResponse.json({ url });
}
