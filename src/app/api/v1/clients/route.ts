import { revalidatePath } from "next/cache";
import { adminWriteError, insertWithSlug, slugTaken } from "@/features/admin/api";
import {
  CASE_STUDY_PAGES,
  CLIENTS_TAG,
  createClient,
  isSlugTaken,
  slugify,
  uniqueSlug,
} from "@/features/clients/service";
import { clientCreateSchema } from "@/features/clients/schema";
import { fail, ok, parseJson, withHandler } from "@/lib/http";
import { expireTag, touchesPublicSite } from "@/lib/revalidate";

/**
 * POST /api/v1/clients: admin only. Public reads go through the cached service. A slug the admin
 * chose is kept as is (409 when another client has it); without one, a free slug is made from
 * the name. Without a displayOrder the client goes last; with one it goes to that position.
 */
export const POST = withHandler(async (request, { requestId }) => {
  const denied = await adminWriteError(request);
  if (denied) return fail(denied, requestId);

  const body = await parseJson(request, clientCreateSchema);
  if (!body.ok) return fail(body.error, requestId);
  const data = body.data;

  if (data.slug && (await isSlugTaken(data.slug))) return fail(slugTaken("client"), requestId);

  const created = await insertWithSlug(
    "client",
    data.slug,
    () => uniqueSlug(slugify(data.name) || `client-${Date.now()}`),
    (slug) =>
      createClient({
        ...data,
        slug,
        industry: data.industry ?? "",
        tagline: data.tagline ?? "",
        servicesDelivered: data.servicesDelivered ?? [],
        techStack: data.techStack ?? [],
        resultHighlights: data.resultHighlights ?? [],
        linkType: data.linkType ?? "none",
        status: data.status ?? "draft",
        startDate: data.startDate ? new Date(data.startDate) : null,
        endDate: data.endDate ? new Date(data.endDate) : null,
      }),
  );
  if (!created.ok) return fail(created.error, requestId);
  const client = created.data;

  // A new draft changes nothing public. A published one changes the lists and the "Next story"
  // link of the client before it.
  if (touchesPublicSite(null, client.status)) {
    expireTag(CLIENTS_TAG);
    revalidatePath("/");
    revalidatePath("/clients");
    revalidatePath(CASE_STUDY_PAGES, "page");
  }
  return ok({ client }, { status: 201 });
});
