"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { errorSummary } from "@/components/admin/form-errors";
import type { ClientView } from "@/features/clients/types";
import { apiRequest } from "@/lib/api-client";
import { cn } from "@/lib/cn";

type Direction = "up" | "down";

const moveButtonId = (clientId: string, direction: Direction) => `move-${clientId}-${direction}`;

/** A client with its place in the whole list (0 first), which is what a typed order means. */
type AdminClient = ClientView & { position: number };

/** The client just beyond this page in the same view, so the edge rows can move across it. */
type Neighbour = { id: string; name: string; position: number };

type AdminClientsTableProps = {
  clients: AdminClient[];
  before?: Neighbour | null;
  after?: Neighbour | null;
  total: number;
  page: number;
  pageCount: number;
  q?: string;
  status?: "draft" | "published";
};

export default function AdminClientsTable({
  clients,
  before = null,
  after = null,
  total,
  page,
  pageCount,
  q: initialQ = "",
  status: initialStatus,
}: AdminClientsTableProps) {
  const router = useRouter();
  const [search, setSearch] = useState(initialQ);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  // Moves are ignored until the list shows the last one's result, so the next move swaps the right
  // rows. The buttons say so with aria-disabled rather than disabled: a disabled button loses
  // focus, which would drop a keyboard user back to the top of the page.
  const [reordering, setReordering] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = reordering || refreshing;
  // The moved row's button to focus once the list has re-rendered in its new order.
  const focusAfterMove = useRef<{ id: string; direction: Direction } | null>(null);
  // Read out by screen readers after a move (a polite status region).
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const target = focusAfterMove.current;
    if (!target || refreshing) return;
    focusAfterMove.current = null;
    // Only put focus back if the move lost it (the button was moved or disabled, and focus fell to
    // the page) or it sits on a button that is now disabled. An admin who has gone on, to the
    // search box or with Tab to the row's other button, keeps their focus and their typing.
    const current = document.activeElement;
    const lost = !current || current === document.body;
    const stuck = current instanceof HTMLButtonElement && current.disabled;
    if (!lost && !stuck) return;
    const same = document.getElementById(moveButtonId(target.id, target.direction));
    const other = document.getElementById(
      moveButtonId(target.id, target.direction === "up" ? "down" : "up"),
    );
    // At the top (or bottom) that button is now disabled, so the row's other one takes focus.
    const button = same instanceof HTMLButtonElement && !same.disabled ? same : other;
    button?.focus();
  }, [clients, refreshing]);

  function listUrl(params: Record<string, string | undefined>) {
    const sp = new URLSearchParams();
    if (params.q) sp.set("q", params.q);
    if (params.status) sp.set("status", params.status);
    if (params.page && params.page !== "1") sp.set("page", params.page);
    return `/admin/clients?${sp.toString()}`;
  }

  function navigate(params: Record<string, string | undefined>) {
    router.push(listUrl(params));
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    navigate({ q: search || undefined, status: initialStatus });
  }

  async function handleToggleStatus(client: ClientView) {
    setToggling(client.id);
    const nextStatus = client.status === "published" ? "draft" : "published";
    const result = await apiRequest(`/api/v1/clients/${client.id}`, {
      method: "PUT",
      body: { status: nextStatus },
    });
    setToggling(null);
    if (!result.ok) {
      toast.error(`Could not update status. ${errorSummary(result.error)}`);
      return;
    }
    toast.success(`${client.name} ${nextStatus === "published" ? "published" : "set to draft"}`);
    router.refresh();
  }

  async function handleToggleFeatured(client: ClientView) {
    setToggling(client.id);
    const result = await apiRequest(`/api/v1/clients/${client.id}`, {
      method: "PUT",
      body: { isFeatured: !client.isFeatured },
    });
    setToggling(null);
    if (!result.ok) {
      toast.error(`Could not update featured status. ${errorSummary(result.error)}`);
      return;
    }
    toast.success(`${client.name} ${!client.isFeatured ? "featured" : "unfeatured"}`);
    router.refresh();
  }

  /** Swaps the client with the row shown above or below it; the public site uses the same order. */
  async function handleReorder(
    client: AdminClient,
    neighbour: Neighbour | null | undefined,
    direction: Direction,
  ) {
    if (!neighbour || busy) return;
    setReordering(true);
    const result = await apiRequest("/api/v1/clients/reorder", {
      method: "POST",
      body: { id: client.id, swapWith: neighbour.id },
    });
    setReordering(false);
    if (!result.ok) {
      toast.error(`Could not reorder. ${errorSummary(result.error)}`);
      return;
    }
    focusAfterMove.current = { id: client.id, direction };
    // The swap gives the client its neighbour's place.
    // Cleared first, then set on the next frame: the same message twice in a row (the same move
    // again later) would otherwise change nothing on the page, and nothing would be read out.
    const message = `${client.name} moved to place ${neighbour.position + 1}.`;
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(message));
    // Across a page edge the client is now on the page before or after: go there (same search and
    // filter), so it is still in view and focus can follow it. Otherwise refresh this page.
    const crossed = neighbour === before ? page - 1 : neighbour === after ? page + 1 : null;
    startRefresh(() => {
      if (crossed === null) router.refresh();
      else
        router.push(
          listUrl({ q: initialQ || undefined, status: initialStatus, page: String(crossed) }),
        );
    });
  }

  async function handleDelete(client: ClientView) {
    if (!confirm(`Delete "${client.name}"? This cannot be undone.`)) return;
    setDeleting(client.id);
    const result = await apiRequest(`/api/v1/clients/${client.id}`, { method: "DELETE" });
    setDeleting(null);
    if (!result.ok) {
      toast.error(`Could not delete client. ${errorSummary(result.error)}`);
      return;
    }
    toast.success(`${client.name} deleted`);
    router.refresh();
  }

  return (
    <div className="grid gap-4">
      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <form onSubmit={handleSearch} className="flex gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search clients..."
            className="h-10 rounded-control border border-line bg-card px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button
            type="submit"
            className="h-10 rounded-control border border-line bg-card px-4 text-sm font-medium text-body hover:bg-card-2"
          >
            Search
          </button>
        </form>
        <div className="flex gap-1">
          {(["", "published", "draft"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => navigate({ q: initialQ || undefined, status: s || undefined })}
              className={cn(
                "h-10 rounded-control border px-3 text-sm font-medium transition-colors",
                (s === "" ? !initialStatus : initialStatus === s)
                  ? "border-accent bg-accent-soft text-ink"
                  : "border-line bg-card text-body hover:bg-card-2",
              )}
            >
              {s === "" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {/* Total */}
      <p className="type-small text-muted">
        {total} client{total !== 1 ? "s" : ""}
      </p>

      {/* Table */}
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-card-2">
              <th className="px-4 py-3 text-left font-semibold text-ink">Place</th>
              <th className="px-4 py-3 text-left font-semibold text-ink">Name</th>
              <th className="px-4 py-3 text-left font-semibold text-ink">Industry</th>
              <th className="px-4 py-3 text-left font-semibold text-ink">Status</th>
              <th className="px-4 py-3 text-left font-semibold text-ink">Featured</th>
              <th className="px-4 py-3 text-left font-semibold text-ink">Actions</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((client, i) => (
              <tr key={client.id} className="border-b border-line last:border-0 hover:bg-card-2">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1">
                    {/* The place in the whole list, also in a filtered view: the number the form takes. */}
                    <span className="w-8 text-center text-muted">{client.position + 1}</span>
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        id={moveButtonId(client.id, "up")}
                        onClick={() => handleReorder(client, clients[i - 1] ?? before, "up")}
                        disabled={!(clients[i - 1] ?? before)}
                        aria-disabled={busy || undefined}
                        className="rounded px-1 text-xs text-muted hover:text-ink disabled:opacity-30 aria-disabled:cursor-wait aria-disabled:opacity-60"
                        aria-label={`Move ${client.name} up`}
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        id={moveButtonId(client.id, "down")}
                        onClick={() => handleReorder(client, clients[i + 1] ?? after, "down")}
                        disabled={!(clients[i + 1] ?? after)}
                        aria-disabled={busy || undefined}
                        className="rounded px-1 text-xs text-muted hover:text-ink disabled:opacity-30 aria-disabled:cursor-wait aria-disabled:opacity-60"
                        aria-label={`Move ${client.name} down`}
                      >
                        ▼
                      </button>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 font-medium text-ink">{client.name}</td>
                <td className="px-4 py-3 text-body">{client.industry}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(client)}
                    disabled={toggling === client.id}
                    className={cn(
                      "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold transition-opacity",
                      client.status === "published"
                        ? "bg-ok/15 text-ok hover:bg-ok/25"
                        : "bg-muted/15 text-muted hover:bg-muted/25",
                      toggling === client.id && "opacity-50",
                    )}
                  >
                    {client.status}
                  </button>
                </td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleToggleFeatured(client)}
                    disabled={toggling === client.id}
                    aria-label={client.isFeatured ? "Remove from featured" : "Mark as featured"}
                    className={cn(
                      "inline-flex items-center justify-center p-1 transition-opacity",
                      client.isFeatured ? "text-amber opacity-100" : "text-muted opacity-40 hover:opacity-70",
                      toggling === client.id && "opacity-30",
                    )}
                  >
                    <Star size={18} className={client.isFeatured ? "fill-amber" : ""} />
                  </button>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/admin/clients/${client.id}/edit`}
                      className="text-xs font-medium text-accent underline-offset-2 hover:underline"
                    >
                      Edit
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDelete(client)}
                      disabled={deleting === client.id}
                      className="text-xs font-medium text-err underline-offset-2 hover:underline disabled:opacity-50"
                    >
                      {deleting === client.id ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pageCount > 1 && (
        <div className="flex items-center justify-between gap-4">
          <p className="type-small text-muted">
            Page {page} of {pageCount}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() =>
                navigate({ q: initialQ || undefined, status: initialStatus, page: String(page - 1) })
              }
              className="h-9 rounded-control border border-line bg-card px-3 text-sm font-medium text-body hover:bg-card-2 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= pageCount}
              onClick={() =>
                navigate({ q: initialQ || undefined, status: initialStatus, page: String(page + 1) })
              }
              className="h-9 rounded-control border border-line bg-card px-3 text-sm font-medium text-body hover:bg-card-2 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
