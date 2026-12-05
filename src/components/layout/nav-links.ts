import { visibleNav } from "@/config/site";
import { hasPublishedPosts } from "@/features/blog/service";
import { getPublishedCaseStudies } from "@/features/case-studies/getPublishedCaseStudies";

/** The header's and footer's links, from one place so the two always agree. */
export async function navLinks() {
  return visibleNav(getPublishedCaseStudies().length > 0, await hasPublishedPosts());
}
