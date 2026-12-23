import type { ClientError } from "@/lib/api-client";

/*
 * Turns admin API errors (the /api/v1 envelope) into the words the admin forms show: field errors
 * under the field they belong to, everything else in one line with the reference to quote.
 */

/** `details.fieldErrors` from an error envelope, or an empty object. */
export function fieldErrorsOf(error: ClientError): Record<string, string[]> {
  const value = error.details?.fieldErrors;
  return value && typeof value === "object" ? (value as Record<string, string[]>) : {};
}

/** One line for a toast or alert: the message, any field problems, and the reference for 5xx. */
export function errorSummary(error: ClientError, omitFields: string[] = []): string {
  const fields = Object.entries(fieldErrorsOf(error))
    .filter(([field]) => !omitFields.includes(field))
    .map(([field, messages]) => `${field}: ${messages[0] ?? "invalid"}`);
  const reference = error.requestId ? ` (reference ${error.requestId.slice(0, 8)})` : "";
  if (fields.length) return `${error.message} ${fields.join("; ")}`;
  return error.code === "INTERNAL" || error.code === "DB_ERROR"
    ? `${error.message}${reference}`
    : error.message;
}

export const MILESTONE_TITLE_MISSING = "Give this milestone a title, or remove it.";

/**
 * Per milestone row, why the server would reject it, or undefined. Only the title can be wrong
 * here: the inputs cap the lengths and the form caps the count. A blank row is flagged rather
 * than dropped, so nothing the admin typed into it is thrown away unseen.
 */
export function milestoneTitleErrors(rows: { title: string }[]): (string | undefined)[] {
  return rows.map((row) => (row.title.trim() ? undefined : MILESTONE_TITLE_MISSING));
}

/** Per milestone row, the server's reason for rejecting it (its fieldErrors are keyed by index). */
export function milestoneErrorsFromServer(
  error: ClientError,
  count: number,
): (string | undefined)[] {
  const byIndex = fieldErrorsOf(error);
  return Array.from({ length: count }, (_, i) => {
    const message = byIndex[String(i)]?.[0];
    return message ? `Check this milestone: ${message}` : undefined;
  });
}
