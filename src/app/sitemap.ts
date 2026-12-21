import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { privacyPolicy } from "@/content/legal/privacy";
import { termsOfService } from "@/content/legal/terms";
import {
  aboutPage,
  contactPage,
  demoWebsitesPage,
  homePage,
  processPage,
  servicesPage,
  startPage,
  workPage,
} from "@/content/pages";
import { allServicePages } from "@/content/services";
import { getPublishedCaseStudies } from "@/features/case-studies/getPublishedCaseStudies";
import { listPostSitemapEntries } from "@/features/blog/service";
import { listClientSitemapEntries } from "@/features/clients/service";
import { absoluteUrl } from "@/lib/seo";

/** The most recent of these dates as an ISO string, or undefined when there are none. */
function newest(dates: Date[]): string | undefined {
  if (dates.length === 0) return undefined;
  return new Date(Math.max(...dates.map((date) => date.getTime()))).toISOString();
}

/**
 * Every public page with the date its content last changed. /work appears once a study is
 * published, and /blog once a post is.
 *
 * Built per request: a sitemap is otherwise prerendered once at build time and never refreshed
 * by the admin's cache invalidation, so it kept listing clients and posts that had since been
 * removed (issue #34). The client and post lists still come from the tagged caches.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const entry = (path: string, updated: string) => ({
    url: absoluteUrl(path),
    lastModified: updated,
  });
  const studies = getPublishedCaseStudies();
  // The services catch their own errors (a failure is cached for minutes, not hours).
  const [posts, clients] = await Promise.all([
    listPostSitemapEntries(),
    listClientSitemapEntries(),
  ]);
  const blogUpdated = newest(posts.map((post) => post.lastModified));
  const clientsUpdated = newest(clients.map((client) => client.updatedAt)) ?? "2026-11-20";

  return [
    entry(homePage.path, homePage.updated),
    entry(servicesPage.path, servicesPage.updated),
    ...allServicePages.map((page) => entry(page.href, page.updated)),
    entry(processPage.path, processPage.updated),
    entry(demoWebsitesPage.path, demoWebsitesPage.updated),
    entry("/clients", clientsUpdated),
    ...clients.map((client) =>
      entry(`/clients/${client.slug}`, client.updatedAt.toISOString()),
    ),
    ...(blogUpdated
      ? [
          entry("/blog", blogUpdated),
          ...posts.map((post) => entry(`/blog/${post.slug}`, post.lastModified.toISOString())),
        ]
      : []),
    ...(studies.length
      ? [
          entry(workPage.path, workPage.updated),
          ...studies.map((study) => entry(`/work/${study.slug}`, study.date)),
        ]
      : []),
    entry(aboutPage.path, aboutPage.updated),
    entry(contactPage.path, contactPage.updated),
    entry(startPage.path, startPage.updated),
    entry("/privacy", privacyPolicy.updated),
    entry("/terms", termsOfService.updated),
  ];
}
