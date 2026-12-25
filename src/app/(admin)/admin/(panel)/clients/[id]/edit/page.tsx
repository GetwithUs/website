import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ClientForm from "@/components/admin/clients/ClientForm";
import { isRecordId } from "@/features/admin/api";
import { requireAdmin } from "@/features/admin/auth";
import { getClientById, getClientPosition } from "@/features/clients/service";

export const metadata: Metadata = { title: "Edit client" };

export default async function EditClientPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  // A malformed id is a missing client, not a database error.
  if (!isRecordId(id)) notFound();
  const [client, position] = await Promise.all([getClientById(id), getClientPosition(id)]);
  if (!client) notFound();

  return (
    <div className="grid gap-8">
      <h1 className="type-h2">Edit client</h1>
      <ClientForm client={client} milestones={client.milestones} position={position ?? undefined} />
    </div>
  );
}
