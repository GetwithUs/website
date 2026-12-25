import { adminWriteError, isMissingReference, isRecordId } from "@/features/admin/api";
import { CLIENTS_TAG, getClientById, upsertMilestones } from "@/features/clients/service";
import { milestonesReplaceSchema } from "@/features/clients/schema";
import { notFound } from "@/lib/errors";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

const clientNotFound = () => notFound("That client does not exist. It may have been deleted.");

/**
 * PUT /api/v1/clients/:id/milestones: admin only. Replaces the client's whole timeline in one
 * transaction, so a rejected list (400, with `fieldErrors` keyed by row index) changes nothing.
 */
export const PUT = withHandler<{ id: string }>(async (request, { params, requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const { id } = await params;
  if (!isRecordId(id)) return fail(clientNotFound(), requestId);

  const body = await parseJson(request, milestonesReplaceSchema);
  if (!body.ok) return fail(body.error, requestId);

  const client = await getClientById(id);
  if (!client) return fail(clientNotFound(), requestId);

  let milestones;
  try {
    milestones = await upsertMilestones(
      id,
      body.data.map((m, i) => ({
        title: m.title,
        description: m.description ?? "",
        milestoneDate: m.milestoneDate ? new Date(m.milestoneDate) : null,
        sortOrder: m.sortOrder ?? i,
      })),
    );
  } catch (error) {
    // The client was deleted between the lookup and the save (another tab, another admin).
    if (isMissingReference(error)) return fail(clientNotFound(), requestId);
    throw error;
  }
  // Deleted while the save waited for the client row.
  if (!milestones) return fail(clientNotFound(), requestId);
  // A draft client's milestones are not public.
  if (touchesPublicSite(client.status)) expireTag(CLIENTS_TAG);
  return ok({ milestones });
});
