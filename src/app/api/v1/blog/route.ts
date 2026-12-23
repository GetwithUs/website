import { revalidatePath } from "next/cache";
import { adminWriteError, isUniqueViolation, slugTaken } from "@/features/admin/api";
import { BLOG_TAG, createPost, isSlugTaken, slugify, uniqueSlug } from "@/features/blog/service";
import { blogCreateSchema } from "@/features/blog/schema";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

/**
 * POST /api/v1/blog: admin only. Public reads go through the cached service, never this route.
 * A slug the admin chose is kept as is (409 when another post has it); without one, a free slug
 * is made from the title.
 */
export const POST = withHandler(async (request, { requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const body = await parseJson(request, blogCreateSchema);
  if (!body.ok) return fail(body.error, requestId);
  const data = body.data;

  if (data.slug && (await isSlugTaken(data.slug))) return fail(slugTaken("post"), requestId);
  const slug = data.slug ?? (await uniqueSlug(slugify(data.title) || `post-${Date.now()}`));

  let post;
  try {
    post = await createPost({
      ...data,
      slug,
      tags: data.tags ?? [],
      status: data.status ?? "draft",
      publishedAt: data.status === "published" ? new Date() : null,
    });
  } catch (error) {
    if (isUniqueViolation(error)) return fail(slugTaken("post"), requestId);
    throw error;
  }

  // A new draft changes nothing public.
  if (touchesPublicSite(null, post.status)) {
    expireTag(BLOG_TAG);
    revalidatePath("/");
    revalidatePath("/blog");
    revalidatePath(`/blog/${post.slug}`);
  }
  return ok({ post }, { status: 201 });
});
