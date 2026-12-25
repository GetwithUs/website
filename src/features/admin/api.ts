import { z } from "zod";
import { getAdmin } from "@/features/admin/auth";
import { AppError, conflict, forbidden, unauthorized } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { verifyOrigin } from "@/server/request";

/*
 * Shared checks for the admin content API (/api/v1/blog and /api/v1/clients). Every JSON route
 * there writes, so each one runs adminWriteError first, inside withHandler. The two image upload
 * routes (multipart, outside the envelope) do their own checks.
 */

/**
 * The error to answer an admin write with, or null to go on. The change must come from this
 * site's own pages (the same Origin check as the public forms) and from a signed-in team member.
 */
export async function adminWriteError(request: Request): Promise<AppError | null> {
  if (!verifyOrigin(request)) return forbidden("Send changes from the admin pages.");
  if (!(await getAdmin())) return unauthorized();
  return null;
}

/** True for a well-formed record id. Anything else is answered 404 before it reaches Postgres. */
export function isRecordId(id: string): boolean {
  return z.uuid().safeParse(id).success;
}

/** 409 for a slug another post or client already has, shown under the form's slug field. */
export function slugTaken(kind: "post" | "client"): AppError {
  const message = `Another ${kind} already uses this slug. Choose a different one.`;
  return new AppError("CONFLICT", message, { details: { fieldErrors: { slug: [message] } } });
}

/** The Postgres error code of a failed query, if any. Drizzle wraps the driver's error in a cause. */
function postgresCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    if ("code" in current && typeof current.code === "string") return current.code;
    current = current.cause;
  }
  return undefined;
}

/**
 * True when a write failed on a unique constraint. On blog posts and clients the slug is the only
 * one, so this is the slug race the explicit check cannot see (two saves at once).
 */
export function isUniqueViolation(error: unknown): boolean {
  return postgresCode(error) === "23505";
}

/**
 * True when a write failed because a row it points at is gone (a foreign key), for example a
 * timeline saved while another tab deletes the client.
 */
export function isMissingReference(error: unknown): boolean {
  return postgresCode(error) === "23503";
}

/** Attempts for a generated slug: each one after a race takes the next free suffix. */
const GENERATED_SLUG_ATTEMPTS = 5;

/**
 * Inserts a post or client under the slug the admin chose (409 on the slug field if it is taken,
 * even in a race) or, when none was sent, under a generated one. A generated slug that a parallel
 * create takes first is not the admin's problem, so it is generated again (the next free suffix)
 * instead of answering "another client already uses this slug" for a slug they never sent.
 */
export async function insertWithSlug<T>(
  kind: "post" | "client",
  chosen: string | undefined,
  generate: () => Promise<string>,
  insert: (slug: string) => Promise<T>,
): Promise<Result<T>> {
  for (let attempt = 1; ; attempt++) {
    const slug = chosen ?? (await generate());
    try {
      return ok(await insert(slug));
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      if (chosen) return err(slugTaken(kind));
      if (attempt >= GENERATED_SLUG_ATTEMPTS) {
        return err(conflict(`Several ${kind}s with this name were saved at once. Save again.`));
      }
    }
  }
}
