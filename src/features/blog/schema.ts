import { z } from "zod";
import { isBlogBlobUrl } from "@/features/blog/blob";
import { withoutSiteName } from "@/lib/seo";

/** Shared by the create and update route handlers. Every field is optional on update. */
export const blogWriteSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only")
    .optional(),
  excerpt: z.string().trim().max(300).optional(),
  contentMarkdown: z.string().max(100_000).optional(),
  coverImageUrl: z
    .string()
    .refine(isBlogBlobUrl, "Upload the cover here instead of pasting a link.")
    .nullable()
    .optional(),
  author: z.string().trim().min(1).max(100).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(12).optional(),
  status: z.enum(["draft", "published"]).optional(),
  // The site's title template adds "| GetwithUs" itself, so a copy typed here is dropped on save
  // (the page also trims it when rendering titles saved before this rule).
  seoTitle: z
    .string()
    .trim()
    .max(200)
    .transform((value) => withoutSiteName(value) || null)
    .nullable()
    .optional(),
  seoDescription: z.string().trim().max(300).nullable().optional(),
});

export const blogCreateSchema = blogWriteSchema.required({ title: true });
