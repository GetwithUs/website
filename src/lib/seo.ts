import type { Metadata } from "next";
import { site } from "@/config/site";

type PageMetadataInput = {
  title: string;
  description: string;
  path: string;
  /** Use the title as-is instead of appending the site name (the home page). */
  absoluteTitle?: boolean;
  /** The segment has its own opengraph-image file, so the default card must not be set here. */
  ownImage?: boolean;
};

// A page-level openGraph object replaces the inherited one, so pages without their own
// opengraph-image file name the default card explicitly.
const defaultImage = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: `${site.name}: software your business runs on`,
};

const escapedName = site.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// One or more trailing "| GetwithUs" (or a hyphen, en dash or em dash before the name), in any
// letter case and with any spacing around the separator.
// The final \s* sits outside the repeated group: inside it, the spaces between repeats could be
// split many ways, and a crafted title (runs of spaces between repeated names) would take
// exponential time on every render.
const trailingSiteName = new RegExp(`(?:\\s*[|\\-\\u2013\\u2014]\\s*${escapedName})+\\s*$`, "i");

/**
 * The title without a trailing "| GetwithUs" or "- GetwithUs" (also with an en or em dash;
 * any case, any spacing, once or repeated), which the title template adds itself. Admin SEO
 * titles often carry it already. The name anywhere else stays.
 */
export function withoutSiteName(title: string): string {
  return title.replace(trailingSiteName, "").trim();
}

/**
 * Metadata for one page: a unique title and description, the canonical URL, and
 * Open Graph and Twitter fields with the default card unless the segment has its own.
 * A title that already ends in the site name keeps only the one the template adds.
 */
export function pageMetadata({
  title: rawTitle,
  description,
  path,
  absoluteTitle = false,
  ownImage = false,
}: PageMetadataInput): Metadata {
  // Omit the key entirely when the segment has its own image; even `images: undefined` hides it.
  const images = ownImage ? {} : { images: [defaultImage] };
  const title = absoluteTitle ? rawTitle : withoutSiteName(rawTitle) || rawTitle;
  const fullTitle = absoluteTitle ? title : `${title} | ${site.name}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: site.name,
      locale: "en",
      url: path,
      title: fullTitle,
      description,
      ...images,
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, ...images },
  };
}

/** An absolute URL on this site, for structured data and emails. */
export function absoluteUrl(path: string): string {
  return path === "/" ? site.url : `${site.url}${path}`;
}
