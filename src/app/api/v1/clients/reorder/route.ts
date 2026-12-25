import { revalidatePath } from "next/cache";
import { adminWriteError } from "@/features/admin/api";
import { clientReorderSchema } from "@/features/admin/schema";
import { CASE_STUDY_PAGES, CLIENTS_TAG, swapClientOrder } from "@/features/clients/service";
import { notFound } from "@/lib/errors";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

/**
 * POST /api/v1/clients/reorder: admin only. Swaps a client with its neighbour in the shared
 * order (the admin table's move up and move down), renumbering every client.
 */
export const POST = withHandler(async (request, { requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const body = await parseJson(request, clientReorderSchema);
  if (!body.ok) return fail(body.error, requestId);

  const swapped = await swapClientOrder(body.data.id, body.data.swapWith);
  if (!swapped) {
    return fail(notFound("One of those clients no longer exists. Reload the list."), requestId);
  }

  // Drafts are not shown publicly, so swapping two of them changes nothing public. Otherwise the
  // lists change, and so can any case study's "Next story" link.
  if (swapped.some((client) => touchesPublicSite(client.status))) {
    expireTag(CLIENTS_TAG);
    revalidatePath("/");
    revalidatePath("/clients");
    revalidatePath(CASE_STUDY_PAGES, "page");
  }
  return ok({ reordered: true });
});
