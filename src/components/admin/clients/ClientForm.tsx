"use client";

import { useId, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  errorSummary,
  milestoneErrorsFromServer,
  milestoneTitleErrors,
  splitFieldErrors,
} from "@/components/admin/form-errors";
import type { ClientView, ClientMilestoneView } from "@/features/clients/types";
import { apiRequest } from "@/lib/api-client";
import { cn } from "@/lib/cn";

type MilestoneRow = {
  id?: string;
  title: string;
  description: string;
  milestoneDate: string;
  sortOrder: number;
  /** Why this row cannot be saved, shown under its title. */
  error?: string;
};

/** The most milestones a client can have (milestonesReplaceSchema). */
const MILESTONE_LIMIT = 20;

/**
 * The control for each field the API can reject, in form order, so a save error is shown under
 * its field and focus goes to the first one. Errors for fields not listed (or not on screen) go
 * in the toast instead.
 */
const FIELD_IDS: Record<string, string> = {
  name: "cf-name",
  slug: "cf-slug",
  industry: "cf-industry",
  tagline: "cf-tagline",
  logoUrl: "cf-logo",
  coverImageUrl: "cf-cover",
  projectBrief: "cf-brief",
  servicesDelivered: "cf-services",
  techStack: "cf-tech",
  resultHighlights: "cf-highlights",
  linkType: "cf-link-type",
  projectUrl: "cf-project-url",
  startDate: "cf-start",
  endDate: "cf-end",
  testimonialText: "cf-testi-text",
  testimonialAuthor: "cf-testi-author",
  displayOrder: "cf-order",
};

/** A field's error message, under the field; its id is the control's id plus "-error". */
function FieldError({ controlId, message }: { controlId: string; message?: string }) {
  return message ? (
    <p id={`${controlId}-error`} className="text-xs text-err">
      {message}
    </p>
  ) : null;
}

/** aria-invalid and aria-describedby for a control whose field has an error. */
function invalidProps(controlId: string, message?: string) {
  return message ? { "aria-invalid": true as const, "aria-describedby": `${controlId}-error` } : {};
}

type ClientFormProps = {
  client?: ClientView & { milestones?: ClientMilestoneView[] };
  milestones?: ClientMilestoneView[];
};

function slugify(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function TagInput({
  id,
  label,
  values,
  onChange,
  placeholder,
  error,
}: {
  id: string;
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  error?: string;
}) {
  const [input, setInput] = useState("");

  function add() {
    const trimmed = input.trim();
    if (trimmed && !values.includes(trimmed)) {
      onChange([...values, trimmed]);
      setInput("");
    }
  }

  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        {label}
      </label>
      <div
        className={cn(
          "flex flex-wrap gap-2 rounded-control border border-line bg-card p-2",
          error && "border-err",
        )}
      >
        {values.map((v, i) => (
          <span
            key={i}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-xs font-medium text-body"
          >
            {v}
            <button
              type="button"
              onClick={() => onChange(values.filter((_, j) => j !== i))}
              className="text-muted hover:text-err"
              aria-label={`Remove ${v}`}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          type="text"
          value={input}
          {...invalidProps(id, error)}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={placeholder ?? "Type and press Enter"}
          className="min-w-24 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
      </div>
      <FieldError controlId={id} message={error} />
    </div>
  );
}

const inputClasses =
  "w-full rounded-control border border-line bg-card px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent aria-invalid:border-err";
const labelClasses = "mb-1 block text-sm font-semibold text-ink";
// min-w-0: a grid item is otherwise as wide as its widest content (a file input is about 300 px),
// which pushed the form wider than a phone screen.
const fieldClasses = "grid min-w-0 gap-1";

export default function ClientForm({ client, milestones: initialMilestones }: ClientFormProps) {
  const router = useRouter();
  const isEdit = !!client;
  const formId = useId();
  // The client's id once it exists. A create whose timeline then fails keeps it, so saving again
  // updates that client instead of creating a second one.
  const [savedId, setSavedId] = useState(client?.id);
  // The API's rejections by field (see FIELD_IDS), shown under each field until it is edited.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [logoUrl, setLogoUrl] = useState(client?.logoUrl ?? "");
  const [coverUrl, setCoverUrl] = useState(client?.coverImageUrl ?? "");
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [name, setName] = useState(client?.name ?? "");
  const [slug, setSlug] = useState(client?.slug ?? "");
  const [slugLocked, setSlugLocked] = useState(isEdit);
  const [industry, setIndustry] = useState(client?.industry ?? "");
  const [tagline, setTagline] = useState(client?.tagline ?? "");
  const [projectBrief, setProjectBrief] = useState(client?.projectBrief ?? "");
  const [services, setServices] = useState<string[]>(client?.servicesDelivered ?? []);
  const [techStack, setTechStack] = useState<string[]>(client?.techStack ?? []);
  const [highlights, setHighlights] = useState<string[]>(client?.resultHighlights ?? []);
  const [projectUrl, setProjectUrl] = useState(client?.projectUrl ?? "");
  const [linkType, setLinkType] = useState(client?.linkType ?? "none");
  const [testimonialText, setTestimonialText] = useState(client?.testimonialText ?? "");
  const [testimonialAuthor, setTestimonialAuthor] = useState(client?.testimonialAuthor ?? "");
  const [startDate, setStartDate] = useState(
    client?.startDate ? client.startDate.toISOString().split("T")[0] : "",
  );
  const [endDate, setEndDate] = useState(
    client?.endDate ? client.endDate.toISOString().split("T")[0] : "",
  );
  const [isFeatured, setIsFeatured] = useState(client?.isFeatured ?? false);
  // Sent only once the admin changes it: a new client then goes last (the API's default), and a
  // save never puts back a number that a reorder in the clients list has changed since.
  const [displayOrder, setDisplayOrder] = useState<number | null>(client?.displayOrder ?? null);
  const [displayOrderChanged, setDisplayOrderChanged] = useState(false);
  const [status, setStatus] = useState<"draft" | "published">(client?.status ?? "draft");
  const [milestones, setMilestones] = useState<MilestoneRow[]>(
    (initialMilestones ?? []).map((m) => ({
      id: m.id,
      title: m.title,
      description: m.description,
      milestoneDate: m.milestoneDate ? m.milestoneDate.toISOString().split("T")[0] : "",
      sortOrder: m.sortOrder,
    })),
  );

  // Slug handled in name input onChange
  async function uploadImage(
    file: File,
    onUrl: (url: string) => void,
    setUploading: (v: boolean) => void,
  ) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/clients/upload", { method: "POST", body: form });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? "Upload failed");
      onUrl(data.url);
      toast.success("Image uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function addMilestone() {
    setMilestones([
      ...milestones,
      { title: "", description: "", milestoneDate: "", sortOrder: milestones.length },
    ]);
  }

  function removeMilestone(i: number) {
    setMilestones(milestones.filter((_, j) => j !== i));
  }

  function updateMilestone(
    i: number,
    field: "title" | "description" | "milestoneDate",
    value: string,
  ) {
    setMilestones(
      milestones.map((m, j) =>
        j === i ? { ...m, [field]: value, error: field === "title" ? undefined : m.error } : m,
      ),
    );
  }

  const milestoneTitleId = (i: number) => `${formId}-milestone-${i}-title`;

  /** Puts each row's error on it and moves focus to the first row that has one. */
  function showMilestoneErrors(errors: (string | undefined)[]) {
    setMilestones((rows) => rows.map((m, i) => ({ ...m, error: errors[i] })));
    const first = errors.findIndex(Boolean);
    if (first !== -1) document.getElementById(milestoneTitleId(first))?.focus();
  }

  function clearFieldError(field: string) {
    setFieldErrors((errors) => {
      if (!(field in errors)) return errors;
      const rest = { ...errors };
      delete rest[field];
      return rest;
    });
  }

  /** Editing a field clears its error: the form's change events carry the control's id. */
  function handleFormChange(e: React.FormEvent<HTMLFormElement>) {
    const id = (e.target as HTMLElement).id;
    const field = Object.keys(FIELD_IDS).find((key) => FIELD_IDS[key] === id);
    if (field) clearFieldError(field);
  }

  function moveMilestone(i: number, dir: "up" | "down") {
    if (dir === "up" && i === 0) return;
    if (dir === "down" && i === milestones.length - 1) return;
    const next = [...milestones];
    const swap = dir === "up" ? i - 1 : i + 1;
    [next[i], next[swap]] = [next[swap]!, next[i]!];
    setMilestones(next.map((m, j) => ({ ...m, sortOrder: j })));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const titleErrors = milestoneTitleErrors(milestones);
    if (titleErrors.some(Boolean)) {
      showMilestoneErrors(titleErrors);
      return;
    }
    setSaving(true);
    setFieldErrors({});
    const payload = {
      name,
      slug: slug || undefined,
      industry,
      tagline,
      logoUrl: logoUrl || null,
      coverImageUrl: coverUrl || null,
      projectBrief,
      servicesDelivered: services,
      techStack,
      resultHighlights: highlights,
      projectUrl: projectUrl || null,
      linkType,
      testimonialText: testimonialText || null,
      testimonialAuthor: testimonialAuthor || null,
      startDate: startDate ? new Date(startDate).toISOString() : null,
      endDate: endDate ? new Date(endDate).toISOString() : null,
      isFeatured,
      displayOrder: displayOrderChanged && displayOrder !== null ? displayOrder : undefined,
      status,
    };

    try {
      const saved = await apiRequest<{ client: { id: string } }>(
        savedId ? `/api/v1/clients/${savedId}` : "/api/v1/clients",
        { method: savedId ? "PUT" : "POST", body: payload },
      );
      if (!saved.ok) {
        // Field problems (a taken slug, a pasted image link...) go under their fields, with focus
        // on the first; anything else goes in a toast.
        const { inline, elsewhere } = splitFieldErrors(saved.error, (field) =>
          Boolean(FIELD_IDS[field] && document.getElementById(FIELD_IDS[field])),
        );
        setFieldErrors(inline);
        const first = Object.keys(FIELD_IDS).find((field) => field in inline);
        if (first) document.getElementById(FIELD_IDS[first]!)?.focus();
        if (!first || elsewhere.length) {
          toast.error(
            `Could not save the client. ${errorSummary(saved.error, Object.keys(inline))}`,
          );
        }
        return;
      }
      const clientId = saved.data.client.id;
      setSavedId(clientId);

      // The timeline is a second request; the client is only "saved" once it succeeds too.
      const timeline = await apiRequest(`/api/v1/clients/${clientId}/milestones`, {
        method: "PUT",
        body: milestones.map((m, i) => ({
          title: m.title,
          description: m.description,
          milestoneDate: m.milestoneDate ? new Date(m.milestoneDate).toISOString() : null,
          sortOrder: i,
        })),
      });
      if (!timeline.ok) {
        showMilestoneErrors(milestoneErrorsFromServer(timeline.error, milestones.length));
        const savedPart = isEdit ? "The client details were saved" : "The client was created";
        // Row problems are shown on their rows (keyed "0", "1"...), so the toast leaves them out.
        const rowKeys = milestones.map((_, i) => String(i));
        toast.error(
          `${savedPart}, but the project timeline was not. ${errorSummary(timeline.error, rowKeys)}`,
        );
        return;
      }

      toast.success(isEdit ? "Client updated" : "Client created");
      router.push("/admin/clients");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!client || !confirm(`Delete "${client.name}"? This cannot be undone.`)) return;
    setDeleting(true);
    const result = await apiRequest(`/api/v1/clients/${client.id}`, { method: "DELETE" });
    setDeleting(false);
    if (!result.ok) {
      toast.error(`Could not delete the client. ${errorSummary(result.error)}`);
      return;
    }
    toast.success("Client deleted");
    router.push("/admin/clients");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} onChange={handleFormChange} className="grid gap-8">
      {/* Basic info */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Basic information</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={fieldClasses}>
            <label htmlFor="cf-name" className={labelClasses}>
              Name <span className="text-err">*</span>
            </label>
            <input
              id="cf-name"
              required
              value={name}
              onChange={(e) => {
                const val = e.target.value;
                setName(val);
                if (!slugLocked) {
                  setSlug(slugify(val));
                  clearFieldError("slug");
                }
              }}
              {...invalidProps("cf-name", fieldErrors.name)}
              className={inputClasses}
              placeholder="Sharma Retail Group"
            />
            <FieldError controlId="cf-name" message={fieldErrors.name} />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="cf-slug" className={labelClasses}>
              Slug
            </label>
            <div className="flex gap-2">
              <input
                id="cf-slug"
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  setSlugLocked(true);
                }}
                {...invalidProps("cf-slug", fieldErrors.slug)}
                className={cn(inputClasses, "flex-1")}
                placeholder="sharma-retail-group"
              />
              {slugLocked && (
                <button
                  type="button"
                  onClick={() => setSlugLocked(false)}
                  className="shrink-0 rounded-control border border-line bg-card px-2 text-xs text-muted hover:text-ink"
                >
                  Auto
                </button>
              )}
            </div>
            <FieldError controlId="cf-slug" message={fieldErrors.slug} />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="cf-industry" className={labelClasses}>
              Industry <span className="text-err">*</span>
            </label>
            <input
              id="cf-industry"
              required
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              {...invalidProps("cf-industry", fieldErrors.industry)}
              className={inputClasses}
              placeholder="Retail & E-commerce"
            />
            <FieldError controlId="cf-industry" message={fieldErrors.industry} />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="cf-tagline" className={labelClasses}>
              Tagline <span className="text-err">*</span>
            </label>
            <input
              id="cf-tagline"
              required
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              {...invalidProps("cf-tagline", fieldErrors.tagline)}
              className={inputClasses}
              placeholder="Short, punchy one-liner about the client"
            />
            <FieldError controlId="cf-tagline" message={fieldErrors.tagline} />
          </div>
        </div>
      </section>

      {/* Images */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Images</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Logo */}
          <div className={fieldClasses}>
            <label htmlFor="cf-logo" className={labelClasses}>
              Logo
            </label>
            {logoUrl && (
              <div className="relative mb-2 h-16 w-32 rounded border border-line p-1">
                <Image
                  src={logoUrl}
                  alt="Logo preview"
                  fill
                  unoptimized
                  className="object-contain"
                />
              </div>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploadingLogo}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadImage(f, setLogoUrl, setUploadingLogo);
              }}
              id="cf-logo"
              {...invalidProps("cf-logo", fieldErrors.logoUrl)}
              className="w-full max-w-full min-w-0 text-sm text-body"
            />
            <FieldError controlId="cf-logo" message={fieldErrors.logoUrl} />
            {uploadingLogo && <p className="text-xs text-muted">Uploading…</p>}
            {/* The address only ever comes from an upload: there is no field to paste a link into. */}
            {logoUrl && (
              <button
                type="button"
                onClick={() => {
                  setLogoUrl("");
                  clearFieldError("logoUrl");
                }}
                className="mt-1 justify-self-start rounded-control border border-line bg-card px-2.5 py-1 text-xs font-medium text-body hover:text-err"
              >
                Remove logo
              </button>
            )}
          </div>
          {/* Cover */}
          <div className={fieldClasses}>
            <label htmlFor="cf-cover" className={labelClasses}>
              Cover image
            </label>
            {coverUrl && (
              <div className="relative mb-2 h-20 w-full overflow-hidden rounded border border-line">
                <Image
                  src={coverUrl}
                  alt="Cover preview"
                  fill
                  unoptimized
                  className="object-cover"
                />
              </div>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploadingCover}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadImage(f, setCoverUrl, setUploadingCover);
              }}
              id="cf-cover"
              {...invalidProps("cf-cover", fieldErrors.coverImageUrl)}
              className="w-full max-w-full min-w-0 text-sm text-body"
            />
            <FieldError controlId="cf-cover" message={fieldErrors.coverImageUrl} />
            {uploadingCover && <p className="text-xs text-muted">Uploading…</p>}
            {coverUrl && (
              <button
                type="button"
                onClick={() => {
                  setCoverUrl("");
                  clearFieldError("coverImageUrl");
                }}
                className="mt-1 justify-self-start rounded-control border border-line bg-card px-2.5 py-1 text-xs font-medium text-body hover:text-err"
              >
                Remove cover image
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Project brief */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Project brief</h2>
        <p className="type-small text-muted">
          Plain Markdown. Use ## headings, bullet lists, and bold text.
        </p>
        <textarea
          id="cf-brief"
          aria-label="Project brief"
          value={projectBrief}
          onChange={(e) => setProjectBrief(e.target.value)}
          rows={12}
          {...invalidProps("cf-brief", fieldErrors.projectBrief)}
          className={cn(inputClasses, "resize-y font-mono text-xs")}
          placeholder="## The challenge&#10;&#10;## What we built&#10;&#10;## The result"
        />
        <FieldError controlId="cf-brief" message={fieldErrors.projectBrief} />
      </section>

      {/* Services, tech, highlights */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Deliverables & results</h2>
        <TagInput
          id="cf-services"
          error={fieldErrors.servicesDelivered}
          label="Services delivered"
          values={services}
          onChange={setServices}
          placeholder="Web Development, WhatsApp Bot…"
        />
        <TagInput
          id="cf-tech"
          error={fieldErrors.techStack}
          label="Tech stack"
          values={techStack}
          onChange={setTechStack}
          placeholder="Next.js, PostgreSQL…"
        />
        <TagInput
          id="cf-highlights"
          error={fieldErrors.resultHighlights}
          label="Result highlights"
          values={highlights}
          onChange={setHighlights}
          placeholder="40% increase in leads…"
        />
      </section>

      {/* External link */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">External link</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={fieldClasses}>
            <label htmlFor="cf-link-type" className={labelClasses}>
              Link type
            </label>
            <select
              id="cf-link-type"
              value={linkType}
              onChange={(e) => setLinkType(e.target.value as typeof linkType)}
              {...invalidProps("cf-link-type", fieldErrors.linkType)}
              className={inputClasses}
            >
              <option value="none">None</option>
              <option value="website">Website</option>
              <option value="android">Android (Google Play)</option>
              <option value="ios">iOS (App Store)</option>
            </select>
            <FieldError controlId="cf-link-type" message={fieldErrors.linkType} />
          </div>
          {linkType !== "none" && (
            <div className={fieldClasses}>
              <label htmlFor="cf-project-url" className={labelClasses}>
                URL
              </label>
              <input
                id="cf-project-url"
                type="url"
                value={projectUrl}
                onChange={(e) => setProjectUrl(e.target.value)}
                {...invalidProps("cf-project-url", fieldErrors.projectUrl)}
                className={inputClasses}
                placeholder="https://…"
              />
              <FieldError controlId="cf-project-url" message={fieldErrors.projectUrl} />
            </div>
          )}
        </div>
      </section>

      {/* Dates */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Project dates</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={fieldClasses}>
            <label htmlFor="cf-start" className={labelClasses}>
              Start date
            </label>
            <input
              id="cf-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              {...invalidProps("cf-start", fieldErrors.startDate)}
              className={inputClasses}
            />
            <FieldError controlId="cf-start" message={fieldErrors.startDate} />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="cf-end" className={labelClasses}>
              End date
            </label>
            <input
              id="cf-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              {...invalidProps("cf-end", fieldErrors.endDate)}
              className={inputClasses}
            />
            <FieldError controlId="cf-end" message={fieldErrors.endDate} />
          </div>
        </div>
      </section>

      {/* Client quote */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Client quote (optional)</h2>
        <div className={fieldClasses}>
          <label htmlFor="cf-testi-text" className={labelClasses}>
            Quote
          </label>
          <textarea
            id="cf-testi-text"
            value={testimonialText}
            onChange={(e) => setTestimonialText(e.target.value)}
            rows={3}
            {...invalidProps("cf-testi-text", fieldErrors.testimonialText)}
            className={cn(inputClasses, "resize-y")}
            placeholder="What the client said…"
          />
          <FieldError controlId="cf-testi-text" message={fieldErrors.testimonialText} />
        </div>
        <div className={fieldClasses}>
          <label htmlFor="cf-testi-author" className={labelClasses}>
            Author
          </label>
          <input
            id="cf-testi-author"
            value={testimonialAuthor}
            onChange={(e) => setTestimonialAuthor(e.target.value)}
            {...invalidProps("cf-testi-author", fieldErrors.testimonialAuthor)}
            className={inputClasses}
            placeholder="Name, Title, Company"
          />
          <FieldError controlId="cf-testi-author" message={fieldErrors.testimonialAuthor} />
        </div>
      </section>

      {/* Milestones */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <div className="flex items-center justify-between">
          <h2 className="type-h4 text-ink">Project timeline</h2>
          <button
            type="button"
            onClick={addMilestone}
            disabled={milestones.length >= MILESTONE_LIMIT}
            className="rounded-control border border-line bg-card px-3 py-1.5 text-sm font-medium text-body hover:bg-card-2 disabled:opacity-50"
          >
            + Add milestone
          </button>
        </div>
        {milestones.length === 0 && (
          <p className="type-small text-muted">No milestones yet.</p>
        )}
        {milestones.map((m, i) => (
          <div key={i} className="grid gap-3 rounded-control border border-line bg-bg-soft p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="type-small font-semibold text-muted">Milestone {i + 1}</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={i === 0}
                  onClick={() => moveMilestone(i, "up")}
                  className="rounded px-2 py-0.5 text-xs text-muted hover:text-ink disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={i === milestones.length - 1}
                  onClick={() => moveMilestone(i, "down")}
                  className="rounded px-2 py-0.5 text-xs text-muted hover:text-ink disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => removeMilestone(i)}
                  className="rounded px-2 py-0.5 text-xs text-err hover:bg-err/10"
                >
                  Remove
                </button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <input
                  id={milestoneTitleId(i)}
                  value={m.title}
                  maxLength={200}
                  onChange={(e) => updateMilestone(i, "title", e.target.value)}
                  aria-label={`Milestone ${i + 1} title`}
                  aria-invalid={m.error ? true : undefined}
                  aria-describedby={m.error ? `${milestoneTitleId(i)}-error` : undefined}
                  className={inputClasses}
                  placeholder="Title (e.g. Discovery)"
                />
                {m.error ? (
                  <p id={`${milestoneTitleId(i)}-error`} className="text-xs text-err">
                    {m.error}
                  </p>
                ) : null}
              </div>
              <input
                type="date"
                aria-label={`Milestone ${i + 1} date`}
                value={m.milestoneDate}
                onChange={(e) => updateMilestone(i, "milestoneDate", e.target.value)}
                className={inputClasses}
              />
            </div>
            <textarea
              value={m.description}
              maxLength={5000}
              onChange={(e) => updateMilestone(i, "description", e.target.value)}
              rows={2}
              className={cn(inputClasses, "resize-none")}
              placeholder="What happened at this milestone…"
            />
          </div>
        ))}
      </section>

      {/* Publishing */}
      <section className="grid gap-4 rounded-card border border-line bg-card p-6">
        <h2 className="type-h4 text-ink">Publishing</h2>
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex gap-3">
            {(["draft", "published"] as const).map((s) => (
              <label key={s} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="status"
                  checked={status === s}
                  onChange={() => setStatus(s)}
                  className="accent-accent"
                />
                <span className="font-medium text-ink capitalize">{s}</span>
              </label>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isFeatured}
              onChange={(e) => setIsFeatured(e.target.checked)}
              className="accent-accent"
            />
            <span className="font-medium text-ink">Featured</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="cf-order" className="text-sm font-medium text-ink">
              Display order
            </label>
            <input
              id="cf-order"
              type="number"
              min={0}
              value={displayOrder ?? ""}
              placeholder={isEdit ? "Unchanged" : "Last"}
              onChange={(e) => {
                setDisplayOrderChanged(true);
                setDisplayOrder(e.target.value === "" ? null : Number(e.target.value));
              }}
              aria-invalid={fieldErrors.displayOrder ? true : undefined}
              aria-describedby={
                fieldErrors.displayOrder ? "cf-order-hint cf-order-error" : "cf-order-hint"
              }
              className="w-28 rounded-control border border-line bg-card px-2 py-1.5 text-sm text-ink aria-invalid:border-err"
            />
            <p id="cf-order-hint" className="w-full text-xs text-muted">
              The place in the clients list, 0 first. Saving a number moves the client there and
              shifts the others; leave it empty to keep it {isEdit ? "where it is" : "last"}.
            </p>
            <FieldError controlId="cf-order" message={fieldErrors.displayOrder} />
          </div>
        </div>
      </section>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex gap-3">
          <button
            type="submit"
            disabled={saving}
            className="rounded-full border border-accent bg-accent px-6 py-2.5 text-sm font-semibold text-accent-ink shadow-[0_8px_20px_var(--glow)] hover:shadow-[0_12px_30px_var(--glow)] disabled:opacity-60"
          >
            {saving ? "Saving…" : savedId ? "Save changes" : "Create client"}
          </button>
          <button
            type="button"
            onClick={() => router.push("/admin/clients")}
            className="rounded-full border border-line bg-card px-6 py-2.5 text-sm font-medium text-body hover:bg-card-2"
          >
            Cancel
          </button>
        </div>
        {isEdit && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting}
            className="rounded-full border border-err/30 bg-err/10 px-5 py-2.5 text-sm font-medium text-err hover:bg-err/20 disabled:opacity-50"
          >
            {deleting ? "Deleting…" : "Delete client"}
          </button>
        )}
      </div>
    </form>
  );
}
