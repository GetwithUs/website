import { revalidatePath } from "next/cache";
import { adminWriteError, isRecordId, isUniqueViolation, slugTaken } from "@/features/admin/api";
import {
  CASE_STUDY_PAGES,
  CLIENTS_TAG,
  deleteClient,
  getClientById,
  isSlugTaken,
  updateClient,
} from "@/features/clients/service";
import { clientWriteSchema } from "@/features/clients/schema";
import { deleteClientImage } from "@/features/clients/blob";
import { notFound } from "@/lib/errors";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

const clientNotFound = () => notFound("That client does not exist. It may have been deleted.");

/** PUT /api/v1/clients/:id: admin only. Partial update; a slug another client has is a 409. */
export const PUT = withHandler<{ id: string }>(async (request, { params, requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const { id } = await params;
  if (!isRecordId(id)) return fail(clientNotFound(), requestId);

  const body = await parseJson(request, clientWriteSchema);
  if (!body.ok) return fail(body.error, requestId);
  const data = body.data;

  const existing = await getClientById(id);
  if (!existing) return fail(clientNotFound(), requestId);

  if (data.slug && data.slug !== existing.slug && (await isSlugTaken(data.slug, id))) {
    return fail(slugTaken("client"), requestId);
  }

  let client;
  try {
    client = await updateClient(id, {
      ...data,
      startDate: data.startDate
        ? new Date(data.startDate)
        : data.startDate === null
          ? null
          : undefined,
      endDate: data.endDate ? new Date(data.endDate) : data.endDate === null ? null : undefined,
    });
  } catch (error) {
    if (isUniqueViolation(error)) return fail(slugTaken("client"), requestId);
    throw error;
  }
  if (!client) return fail(clientNotFound(), requestId);

  if (touchesPublicSite(existing.status, client.status)) {
    expireTag(CLIENTS_TAG);
    revalidatePath("/");
    revalidatePath("/clients");
    revalidatePath(`/clients/${existing.slug}`);
    if (client.slug !== existing.slug) revalidatePath(`/clients/${client.slug}`);
    // A new position renumbers the list, which can change any case study's "Next story".
    if (data.displayOrder !== undefined) revalidatePath(CASE_STUDY_PAGES, "page");
  }
  // Only now that the row points at the new images are the replaced ones removed, so a failed
  // update never leaves the client linking to deleted files. Cleanup is best effort.
  if (data.logoUrl !== undefined && data.logoUrl !== existing.logoUrl) {
    await deleteClientImage(existing.logoUrl);
  }
  if (data.coverImageUrl !== undefined && data.coverImageUrl !== existing.coverImageUrl) {
    await deleteClientImage(existing.coverImageUrl);
  }
  return ok({ client });
});

/** DELETE /api/v1/clients/:id: admin only. Deletes the client, then its Blob images. */
export const DELETE = withHandler<{ id: string }>(async (request, { params, requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const { id } = await params;
  if (!isRecordId(id)) return fail(clientNotFound(), requestId);

  // Remove the row first, so a failed delete never leaves a client linking to deleted images.
  const deleted = await deleteClient(id);
  if (!deleted) return fail(clientNotFound(), requestId);
  if (touchesPublicSite(deleted.status)) {
    expireTag(CLIENTS_TAG);
    revalidatePath("/");
    revalidatePath("/clients");
    revalidatePath(`/clients/${deleted.slug}`);
  }
  // Then its images, best effort.
  await Promise.all([deleteClientImage(deleted.logoUrl), deleteClientImage(deleted.coverImageUrl)]);
  return ok({ deleted: true });
});
