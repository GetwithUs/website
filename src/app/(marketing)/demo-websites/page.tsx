import JsonLd from "@/components/layout/JsonLd";
import ClosingCta from "@/components/sections/ClosingCta";
import DemoSites from "@/components/sections/DemoSites";
import PageHero from "@/components/sections/PageHero";
import { demoWebsitesPage } from "@/content/pages";
import { breadcrumbJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: demoWebsitesPage.title,
  description: demoWebsitesPage.description,
  path: demoWebsitesPage.path,
});

const crumbs = [
  { name: "Home", path: "/" },
  { name: demoWebsitesPage.title, path: demoWebsitesPage.path },
];

/**
 * /demo-websites, where the nav's "Demos" goes: the demo sites with a preview each and a button
 * that opens the live demo (another app, under /demos) in a new tab, so visitors stay here.
 */
export default function DemoWebsitesPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd(crumbs)} />
      <PageHero
        id="demo-websites-title"
        title={demoWebsitesPage.title}
        lead={demoWebsitesPage.lead}
        crumbs={crumbs}
      />
      <DemoSites intro={false} eager className="py-16 md:py-20" />
      <ClosingCta />
    </>
  );
}
