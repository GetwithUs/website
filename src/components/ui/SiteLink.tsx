import Link from "next/link";
import type { ComponentPropsWithRef } from "react";
import { isDemosPath } from "@/config/demos";

type SiteLinkProps = Omit<ComponentPropsWithRef<"a">, "href"> & { href: string };

/**
 * A link to a page on this domain: next/link for this app's pages, and a plain `<a>` for the
 * demo websites, which are a separate app (zone) that next/link cannot navigate to.
 */
export default function SiteLink({ href, ...rest }: SiteLinkProps) {
  if (isDemosPath(href)) return <a href={href} {...rest} />;
  return <Link href={href} {...rest} />;
}
