import { ArrowRight, Check } from "lucide-react";
import Image from "next/image";
import Button from "@/components/ui/Button";
import Container from "@/components/ui/Container";
import Icon from "@/components/ui/Icon";
import SectionIntro from "@/components/ui/SectionIntro";
import { demoSites, demoSitesSection, type DemoSite } from "@/content/demo-sites";
import { cn } from "@/lib/cn";

/**
 * A laptop-style browser frame with the demo's home page, and the phone view in front of it.
 * Decorative: it sits inside a link hidden from assistive technology (the button carries the
 * name), so the images have empty alt text.
 */
function Preview({ site, eager, first }: { site: DemoSite; eager: boolean; first: boolean }) {
  return (
    <div className="relative pr-[13%] pb-[9%]">
      <div className="overflow-hidden rounded-[14px] border border-line-2 bg-card shadow-soft">
        <div className="flex items-center gap-2 border-b border-line bg-card-2 px-3.5 py-2.5">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-line-2" />
            <span className="size-2.5 rounded-full bg-line-2" />
            <span className="size-2.5 rounded-full bg-line-2" />
          </span>
          <span className="ml-2 min-w-0 flex-1 truncate rounded-full bg-card px-3 py-1 text-xs text-muted">
            {site.address}
          </span>
        </div>
        {/* sizes: the rendered widths at 390, 768, 1024 and 1440 px viewports (296, 280, 388, 464 px). */}
        {/* With eager, the first card's laptop shot (the page's largest paint) loads at once with high
            priority; the rest stay lazy (the second is below the fold on phones). */}
        <Image
          src={site.desktop}
          alt=""
          placeholder="blur"
          sizes="(min-width: 1200px) 464px, (min-width: 768px) 38vw, 76vw"
          className="block h-auto w-full"
          {...(eager && first ? { loading: "eager" as const, fetchPriority: "high" as const } : {})}
        />
      </div>
      {/* The phone's bezel uses the editor surface, which stays dark in both themes (as in AppFlowDemo). */}
      <div className="absolute right-0 bottom-0 w-[27%] overflow-hidden rounded-[18px] border-[5px] border-ed-bg bg-ed-bg shadow-soft ring-1 ring-white/10">
        <Image
          src={site.phone}
          alt=""
          placeholder="blur"
          sizes="(min-width: 1200px) 135px, (min-width: 768px) 11vw, 22vw"
          className="block h-auto w-full rounded-[13px]"
        />
      </div>
    </div>
  );
}

/**
 * "Demo websites": each demo site with a preview, what it shows, and a link that opens the live
 * demo in a new tab. On the home page (centred, with its heading), the web development page
 * (left-aligned, that page's block spacing) and the /demo-websites page (no heading: the page's
 * own h1 introduces it).
 */
export default function DemoSites({
  align = "center",
  intro = true,
  eager = false,
  className = "py-20 md:py-[120px]",
}: {
  align?: "center" | "left";
  /** Show the section's own heading and lead. Off where the page heading already says it. */
  intro?: boolean;
  /** Load the first laptop screenshot at once, with high priority: only where it's above the fold. */
  eager?: boolean;
  className?: string;
}) {
  if (demoSites.length === 0) return null;
  const centred = align === "center";
  // Under the section's h2 the demo names are h3; with no intro they sit right under the page h1.
  const Name = intro ? "h3" : "h2";
  return (
    <section
      {...(intro
        ? { "aria-labelledby": "demo-sites-title" }
        : { "aria-label": demoSitesSection.label })}
      className={className}
    >
      <Container>
        {intro ? (
          <SectionIntro
            id="demo-sites-title"
            title={demoSitesSection.title}
            lead={demoSitesSection.lead}
            align={align}
          />
        ) : null}
        <ul
          className={cn(
            "grid gap-10 md:grid-cols-2 lg:gap-12",
            intro && (centred ? "mt-14" : "mt-10"),
          )}
        >
          {demoSites.map((site, index) => (
            <li key={site.href} className="flex flex-col">
              {/* The preview repeats the button's link for pointer users; keyboard and screen readers get the button. */}
              <a
                href={site.href}
                target="_blank"
                rel="noopener"
                tabIndex={-1}
                aria-hidden="true"
                className="block transition-transform duration-300 ease-out hover:-translate-y-1"
              >
                <Preview site={site} eager={eager} first={index === 0} />
              </a>
              <p className="mt-7 type-small font-semibold text-accent">{site.kind}</p>
              <Name className="mt-1 type-h3 text-ink">{site.name}</Name>
              <p className="mt-2.5 text-body">{site.summary}</p>
              {/* One column from 768 to 1023 px, where each card is only about 320 px wide. */}
              <ul className="mt-4 grid gap-2 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
                {site.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 type-small text-body">
                    <Icon icon={Check} size={16} className="mt-0.5 shrink-0 text-accent" />
                    {feature}
                  </li>
                ))}
              </ul>
              {/* mt-auto lines the two buttons up when one card's text runs longer. */}
              <div className="mt-auto pt-6">
                <Button href={site.href} target="_blank" rel="noopener" variant="secondary">
                  {demoSitesSection.open}
                  <span className="sr-only"> {`${site.name} ${demoSitesSection.newTab}`}</span>
                  <Icon icon={ArrowRight} size={16} />
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <p
          className={cn(
            "max-w-[40em] type-small text-muted",
            centred ? "mx-auto mt-12 text-center" : "mt-10",
          )}
        >
          {demoSitesSection.note}
        </p>
      </Container>
    </section>
  );
}
