import { isFilled, known, site } from "@/config/site";
import type { FaqItem, ServicePage } from "@/content/types";
import type { BlogPostView } from "@/features/blog/types";
import type { ClientView } from "@/features/clients/types";
import { absoluteUrl } from "@/lib/seo";

type Thing = { "@context"?: "https://schema.org"; "@type": string } & Record<string, unknown>;

export type JsonLdData = Thing | readonly Thing[];

/**
 * The organization behind the site. Owner facts (legal name, email, phone) are
 * included only once known; `sameAs` lists only real profiles from site config.
 */
export function organizationJsonLd(): Thing {
  const legalName = known(site.legalEntity);
  const email = known(site.contact.email);
  const telephone = known(site.contact.phone);
  const address = known(site.contact.address);
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: site.name,
    ...(legalName ? { legalName } : {}),
    url: site.url,
    logo: absoluteUrl("/icon.svg"),
    ...(address
      ? {
          address: {
            "@type": "PostalAddress",
            streetAddress: address,
            addressLocality: "Dehradun",
            addressRegion: "Uttarakhand",
            addressCountry: "IN",
          },
        }
      : {}),
    ...(email || telephone
      ? {
          contactPoint: {
            "@type": "ContactPoint",
            contactType: "sales",
            ...(email ? { email } : {}),
            ...(telephone ? { telephone } : {}),
          },
        }
      : {}),
    ...(site.social.length ? { sameAs: site.social.map((link) => link.href) } : {}),
  };
}

/** The website itself. */
export function websiteJsonLd(): Thing {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: site.name,
    url: site.url,
    description: site.description,
  };
}

/** A service page, offered by the organization. */
export function serviceJsonLd(page: ServicePage): Thing {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: page.name,
    description: page.summary,
    url: absoluteUrl(page.href),
    serviceType: page.name,
    provider: { "@type": "Organization", name: site.name, url: site.url },
  };
}

/** FAQPage built from the same question list the page renders, leaving out answers still waiting on the owner. */
export function faqJsonLd(faqs: readonly FaqItem[]): Thing {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs
      .filter((faq) => isFilled(faq.question) && isFilled(faq.answer))
      .map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
  };
}

/** Breadcrumbs for nested pages. The first item should be the home page. */
export function breadcrumbJsonLd(items: readonly { name: string; path: string }[]): Thing {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/** AboutPage + Organization schema for /about, with founder entries only when supplied. */
export function aboutPageJsonLd(
  founders: readonly { name: string; role?: string; linkedin?: string; portfolio?: string }[],
): Thing[] {
  const org = organizationJsonLd();
  const founderNodes =
    founders.length > 0
      ? {
          founder: founders.map((f) => ({
            "@type": "Person",
            name: f.name,
            jobTitle: f.role ?? "Co-founder",
            ...(f.portfolio ? { url: f.portfolio } : {}),
            ...(f.linkedin ? { sameAs: f.linkedin } : {}),
          })),
        }
      : {};

  const aboutPage: Thing = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: "About",
    url: absoluteUrl("/about"),
    description: site.description,
    publisher: { "@type": "Organization", name: site.name, url: site.url },
  };

  return [{ ...org, ...founderNodes }, aboutPage];
}

/** The site as the publisher (and default author) of its own articles. */
function publisher(): Thing {
  return {
    "@type": "Organization",
    name: site.name,
    url: site.url,
    logo: { "@type": "ImageObject", url: absoluteUrl("/icon.svg") },
  };
}

/**
 * A blog post, from its database row. The author is a person unless it is the site's own
 * name; the image is the cover, or the post's generated Open Graph card.
 * Database text goes into a script element, so render this only through JsonLd, which
 * escapes "<".
 */
export function blogPostingJsonLd(
  post: Pick<
    BlogPostView,
    | "title"
    | "slug"
    | "author"
    | "tags"
    | "coverImageUrl"
    | "publishedAt"
    | "createdAt"
    | "updatedAt"
  >,
  description: string,
): Thing {
  const path = `/blog/${post.slug}`;
  const author = post.author.trim();
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description,
    url: absoluteUrl(path),
    mainEntityOfPage: absoluteUrl(path),
    datePublished: (post.publishedAt ?? post.createdAt).toISOString(),
    dateModified: post.updatedAt.toISOString(),
    author:
      author && author.toLowerCase() !== site.name.toLowerCase()
        ? { "@type": "Person", name: author }
        : { "@type": "Organization", name: site.name, url: site.url },
    publisher: publisher(),
    image: post.coverImageUrl ?? absoluteUrl(`${path}/opengraph-image`),
    ...(post.tags.length ? { keywords: post.tags.join(", ") } : {}),
    inLanguage: "en",
  };
}

/**
 * A client case study, from its database row, as an Article about that client. Rendered
 * only through JsonLd (see blogPostingJsonLd).
 */
export function caseStudyJsonLd(
  client: Pick<
    ClientView,
    | "name"
    | "slug"
    | "industry"
    | "coverImageUrl"
    | "logoUrl"
    | "techStack"
    | "createdAt"
    | "updatedAt"
  >,
  description: string,
): Thing {
  const path = `/clients/${client.slug}`;
  const image = client.coverImageUrl ?? client.logoUrl;
  const keywords = [client.industry, ...client.techStack]
    .map((word) => word.trim())
    .filter(Boolean);
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: `${client.name} case study`,
    description,
    url: absoluteUrl(path),
    mainEntityOfPage: absoluteUrl(path),
    // Clients have no publish date of their own; the record's creation is the closest.
    datePublished: client.createdAt.toISOString(),
    dateModified: client.updatedAt.toISOString(),
    author: { "@type": "Organization", name: site.name, url: site.url },
    publisher: publisher(),
    about: { "@type": "Organization", name: client.name },
    ...(image ? { image } : {}),
    ...(keywords.length ? { keywords: keywords.join(", ") } : {}),
    inLanguage: "en",
  };
}
