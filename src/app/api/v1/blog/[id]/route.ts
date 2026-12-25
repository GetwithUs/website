import { revalidatePath } from "next/cache";
import { adminWriteError, isRecordId, isUniqueViolation, slugTaken } from "@/features/admin/api";
import { deleteBlogImage } from "@/features/blog/blob";
import { blogWriteSchema } from "@/features/blog/schema";
import {
  BLOG_TAG,
  deletePost,
  getPostById,
  isSlugTaken,
  updatePost,
} from "@/features/blog/service";
import { notFound } from "@/lib/errors";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

const postNotFound = () => notFound("That post does not exist. It may have been deleted.");

function revalidateBlog(...slugs: (string | null | undefined)[]) {
  expireTag(BLOG_TAG);
  revalidatePath("/");
  revalidatePath("/blog");
  for (const slug of slugs) {
    if (slug) revalidatePath(`/blog/${slug}`);
  }
}

/**
 * PATCH /api/v1/blog/:id: admin only. Partial update; publishing stamps published_at once. A
 * slug another post has is a 409, never silently renamed.
 */
export const PATCH = withHandler<{ id: string }>(async (request, { params, requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const { id } = await params;
  if (!isRecordId(id)) return fail(postNotFound(), requestId);

  const body = await parseJson(request, blogWriteSchema);
  if (!body.ok) return fail(body.error, requestId);
  const data = body.data;

  const existing = await getPostById(id);
  if (!existing) return fail(postNotFound(), requestId);

  const slug = data.slug ?? existing.slug;
  if (slug !== existing.slug && (await isSlugTaken(slug, id))) {
    return fail(slugTaken("post"), requestId);
  }

  const oldImage = existing.coverImageUrl;
  let newImage = oldImage;
  if ("coverImageUrl" in data) newImage = data.coverImageUrl ?? null;

  let publishedAt = existing.publishedAt;
  const nextStatus = data.status ?? existing.status;
  if (nextStatus === "published" && !publishedAt) publishedAt = new Date();
  if (nextStatus === "draft") publishedAt = null;

  let post;
  try {
    post = await updatePost(id, {
      ...data,
      slug,
      tags: data.tags ?? existing.tags,
      publishedAt,
      coverImageUrl: newImage,
    });
  } catch (error) {
    if (isUniqueViolation(error)) return fail(slugTaken("post"), requestId);
    throw error;
  }
  if (!post) return fail(postNotFound(), requestId);

  // Refresh the site first; the old image is cleaned up afterwards and can never block it.
  if (touchesPublicSite(existing.status, post.status)) revalidateBlog(existing.slug, post.slug);
  if (oldImage && oldImage !== newImage) await deleteBlogImage(oldImage);
  return ok({ post });
});

/** DELETE /api/v1/blog/:id: admin only. Removes the row, then its Blob. */
export const DELETE = withHandler<{ id: string }>(async (request, { params, requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const { id } = await params;
  if (!isRecordId(id)) return fail(postNotFound(), requestId);

  const post = await deletePost(id);
  if (!post) return fail(postNotFound(), requestId);
  if (touchesPublicSite(post.status)) revalidateBlog(post.slug);
  await deleteBlogImage(post.coverImageUrl);
  return ok({ deleted: true });
});
