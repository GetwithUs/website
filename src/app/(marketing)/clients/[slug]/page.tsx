import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import ExternalLinkButton from "@/components/clients/ExternalLinkButton";
import MilestoneTimeline from "@/components/clients/MilestoneTimeline";
import Markdown from "@/components/blog/Markdown";
import JsonLd from "@/components/layout/JsonLd";
import Button from "@/components/ui/Button";
import Container from "@/components/ui/Container";
import {
  getClientBySlug,
  getNextClient,
  listPublishedClientSlugs,
} from "@/features/clients/service";
import {
  caseStudyDescription,
  OVERVIEW_HEADING,
  withoutLeadingHeading,
} from "@/features/clients/case-study";
import { clientInitials } from "@/features/clients/initials";
import { formatDate } from "@/lib/dates";
import { caseStudyJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";

type Props = {
  params: Promise<{ slug: string }>;
};

// A client published after the last deploy has no prerendered page; like /blog/[slug], the
// page may block while it renders on first visit instead of failing with a 500.
export const instant = false;

export async function generateStaticParams() {
  const slugs = await listPublishedClientSlugs();
  // Cache Components needs at least one param; the placeholder 404s at runtime.
  return slugs.length ? slugs.map((slug) => ({ slug })) : [{ slug: "__placeholder__" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const client = await getClientBySlug(slug);

  if (!client) {
    return { title: "Client not found" };
  }

  return pageMetadata({
    title: `${client.name} case study`,
    description: caseStudyDescription(client),
    path: `/clients/${client.slug}`,
  });
}

export default async function ClientDetailPage({ params }: Props) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);

  if (!client) {
    notFound();
  }

  const nextClient = await getNextClient(client.slug);
  // The template heads the brief with "Project Overview"; a brief that opens with the same
  // heading would show it twice.
  const brief = withoutLeadingHeading(client.projectBrief, OVERVIEW_HEADING);

  // Compute duration
  let durationStr = "Ongoing";
  if (client.startDate && client.endDate) {
    durationStr = `${formatDate(client.startDate)} to ${formatDate(client.endDate)}`;
  } else if (client.startDate) {
    durationStr = `Started ${formatDate(client.startDate)}`;
  }

  return (
    <article className="py-12 sm:py-20">
      <JsonLd data={caseStudyJsonLd(client, caseStudyDescription(client))} />
      <Container>
        {/* Back Link */}
        <div className="mb-8">
          <Link
            href="/clients"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"
          >
            &larr; Back to all clients
          </Link>
        </div>

        {/* Hero Section */}
        <div className="rounded-card border border-line bg-card p-6 sm:p-10 lg:p-12">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-4 max-w-2xl">
              <div className="flex flex-wrap items-center gap-3">
                {client.logoUrl ? (
                  <div className="relative h-12 w-32">
                    <Image
                      src={client.logoUrl}
                      alt={`${client.name} logo`}
                      fill
                      className="object-contain object-left"
                      sizes="128px"
                      priority
                    />
                  </div>
                ) : (
                  <div className="grid size-12 place-items-center rounded-xl bg-accent-soft font-display text-lg font-bold text-ink">
                    {clientInitials(client.name)}
                  </div>
                )}
                <span className="rounded-full border border-line bg-bg-soft px-3 py-1 text-xs font-semibold text-accent">
                  {client.industry}
                </span>
                <span className="text-xs font-medium text-muted">
                  {durationStr}
                </span>
              </div>

              <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl md:text-5xl">
                {client.name}
              </h1>
              <p className="text-lg text-body sm:text-xl">
                {client.tagline}
              </p>
            </div>

            {/* External link action */}
            {client.projectUrl && client.linkType !== "none" && (
              <div className="shrink-0 pt-2 lg:pt-0">
                <ExternalLinkButton
                  projectUrl={client.projectUrl}
                  linkType={client.linkType}
                />
              </div>
            )}
          </div>

          {/* Cover image if available */}
          {client.coverImageUrl && (
            <div className="relative mt-8 aspect-video w-full overflow-hidden rounded-xl border border-line">
              <Image
                src={client.coverImageUrl}
                alt={`${client.name} project cover`}
                fill
                className="object-cover"
                sizes="(max-width: 1200px) 100vw, 1200px"
              />
            </div>
          )}
        </div>

        {/* Outcomes: free text from the admin, so no label that claims each one is a metric. */}
        {client.resultHighlights && client.resultHighlights.length > 0 && (
          <div className="mt-12">
            <h2 className="font-display text-xl font-bold text-ink sm:text-2xl">Outcomes</h2>
            <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {client.resultHighlights.map((stat, idx) => (
                <li
                  key={idx}
                  className="flex gap-3 rounded-card border border-line bg-card p-6 shadow-sm"
                >
                  <span
                    aria-hidden="true"
                    className="mt-2.5 size-2 shrink-0 rounded-full bg-accent"
                  />
                  <p className="font-display text-lg font-bold text-ink sm:text-xl">{stat}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Main Content Grid: Brief & Details */}
        <div className="mt-16 grid gap-12 lg:grid-cols-[1fr_320px]">
          {/* Left Column: Markdown Project Brief */}
          <div className="space-y-12">
            <div>
              <h2 className="mb-6 font-display text-2xl font-bold text-ink sm:text-3xl">
                {OVERVIEW_HEADING}
              </h2>
              {brief.trim() ? (
                <Markdown content={brief} />
              ) : (
                <p className="text-body">No project details provided yet.</p>
              )}
            </div>

            {/* Milestone Timeline */}
            {client.milestones && client.milestones.length > 0 && (
              <div className="border-t border-line pt-12">
                <h2 className="mb-8 font-display text-2xl font-bold text-ink sm:text-3xl">
                  Project Delivery Journey
                </h2>
                <MilestoneTimeline milestones={client.milestones} />
              </div>
            )}

            {/* Client Quote */}
            {client.testimonialText && (
              <div className="border-t border-line pt-12">
                <blockquote className="rounded-card border border-accent/20 bg-accent-soft p-8 sm:p-10">
                  <p className="font-display text-lg font-medium italic text-ink sm:text-xl">
                    &ldquo;{client.testimonialText}&rdquo;
                  </p>
                  {client.testimonialAuthor && (
                    <footer className="mt-4 font-semibold text-accent">
                      - {client.testimonialAuthor}
                    </footer>
                  )}
                </blockquote>
              </div>
            )}
          </div>

          {/* Right Column Sidebar: Services, Tech Stack */}
          <aside className="space-y-8 lg:border-l lg:border-line lg:pl-8">
            {/* Services Delivered */}
            {client.servicesDelivered && client.servicesDelivered.length > 0 && (
              <div>
                <h3 className="type-label uppercase text-muted">
                  Services Delivered
                </h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {client.servicesDelivered.map((srv, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-ink"
                    >
                      {srv}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Tech Stack */}
            {client.techStack && client.techStack.length > 0 && (
              <div>
                <h3 className="type-label uppercase text-muted">
                  Technologies Used
                </h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {client.techStack.map((tech, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-line bg-bg-soft px-3 py-1 text-xs font-medium text-body"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Share or Contact Action */}
            <div className="rounded-card border border-line bg-card p-6">
              <h3 className="font-display text-lg font-bold text-ink">
                Need similar results?
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-body">
                Let&apos;s evaluate your current systems and architect a tailored roadmap.
              </p>
              <Button href="/start" size="sm" className="mt-4 w-full">
                Schedule a consultation
              </Button>
            </div>
          </aside>
        </div>

        {/* Next Client / Footer navigation */}
        {nextClient && (
          <div className="mt-20 border-t border-line pt-10">
            <div className="flex items-center justify-between">
              <div>
                <span className="type-small uppercase text-muted">Next Story</span>
                <h4 className="mt-1 font-display text-xl font-bold text-ink">
                  {nextClient.name}
                </h4>
              </div>
              <Button href={`/clients/${nextClient.slug}`} variant="secondary">
                Read next &rarr;
              </Button>
            </div>
          </div>
        )}
      </Container>
    </article>
  );
}
