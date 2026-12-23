import * as z from "zod/mini";

/**
 * What still keeps a brief step's Continue disabled: the message of each rule the current
 * answers break, once each, in field order. Empty once the step validates.
 */
export function whatIsMissing(schema: z.ZodMiniType, values: unknown): string[] {
  const result = z.safeParse(schema, values);
  if (result.success) return [];
  return [...new Set(result.error.issues.map((issue) => issue.message))];
}
