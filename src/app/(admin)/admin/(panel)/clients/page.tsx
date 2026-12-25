import { Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AdminClientsTable from "@/components/admin/clients/AdminClientsTable";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import ErrorState from "@/components/ui/ErrorState";
import { listClientsAdmin } from "@/features/clients/service";
import { requireAdmin } from "@/features/admin/auth";
import { newRequestId } from "@/lib/ids";
import { logger } from "@/lib/logger";

export const instant = false;
export const metadata: Metadata = { title: "Clients" };

export default async function AdminClientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin("/admin/clients");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const status = sp.status === "draft" || sp.status === "published" ? sp.status : undefined;
  const requested = typeof sp.page === "string" ? Number(sp.page) : 1;
  const page = Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 1;

  // A failed read must not look like an empty list: "No clients yet" would invite re-adding them.
  let result: Awaited<ReturnType<typeof listClientsAdmin>> | null = null;
  let reference: string | undefined;
  try {
    result = await listClientsAdmin({ q, status, page });
  } catch (error) {
    reference = newRequestId();
    logger.error("Admin clients list failed", { requestId: reference, error });
  }

  // A page past the end (the only client on the last page was just deleted) goes to the last
  // page instead of saying "No clients yet" while there are clients. Outside the try: redirect
  // works by throwing.
  if (result && result.clients.length === 0 && result.total > 0 && page > result.pageCount) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (result.pageCount > 1) params.set("page", String(result.pageCount));
    const query = params.toString();
    redirect(query ? `/admin/clients?${query}` : "/admin/clients");
  }

  return (
    <div className="grid gap-8">
      <div className="flex items-center justify-between gap-4">
        <h1 className="type-h2">Clients</h1>
        <Button href="/admin/clients/new" size="sm">
          New client
        </Button>
      </div>

      {!result ? (
        <ErrorState title="Could not load clients" reference={reference}>
          The database did not answer, so the list cannot be shown. Reload the page in a moment.
        </ErrorState>
      ) : result.clients.length ? (
        <AdminClientsTable
          clients={result.clients}
          before={result.before}
          after={result.after}
          total={result.total}
          page={page}
          pageCount={result.pageCount}
          q={q}
          status={status}
        />
      ) : q || status ? (
        <EmptyState icon={Users} title="No clients match these filters">
          <Link href="/admin/clients" className="text-accent underline underline-offset-2">
            Show all clients
          </Link>
        </EmptyState>
      ) : (
        <EmptyState icon={Users} title="No clients yet">
          <Link href="/admin/clients/new" className="text-accent underline underline-offset-2">
            Add your first client
          </Link>
        </EmptyState>
      )}
    </div>
  );
}
