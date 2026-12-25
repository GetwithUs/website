import MegaMenu from "@/components/layout/MegaMenu";
import MobileMenu from "@/components/layout/MobileMenu";
import { navLinks } from "@/components/layout/nav-links";
import ThemeToggle from "@/components/layout/ThemeToggle";
import Button from "@/components/ui/Button";
import Container from "@/components/ui/Container";
import Logo from "@/components/ui/Logo";
import { serviceLines } from "@/content/services/catalog";

/**
 * Sticky header on a blurred, translucent surface: logo, the navigation with
 * the services mega menu, the theme switch, and the primary action.
 */
export default async function Header() {
  const links = await navLinks();
  return (
    // data-site-header: its controls never scroll the page when focused (globals.css).
    <header
      data-site-header=""
      className="sticky top-0 z-40 border-b border-line bg-hdr backdrop-blur-md"
    >
      {/* A narrower gap from 1024 to 1279 px, so the full nav fits (see navLinkClasses in MegaMenu). */}
      <Container className="flex h-[var(--header-h)] items-center justify-between gap-5 lg:gap-3 xl:gap-5">
        <Logo />
        <MegaMenu services={serviceLines} links={links} />
        <div className="flex items-center gap-2.5">
          <ThemeToggle />
          <div className="max-[520px]:hidden">
            <Button href="/start">Start a project</Button>
          </div>
          <MobileMenu services={serviceLines} links={links} />
        </div>
      </Container>
    </header>
  );
}
