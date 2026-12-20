import type { StaticImageData } from "next/image";
import dentalDesktop from "@/assets/demos/dental-desktop.jpg";
import dentalMobile from "@/assets/demos/dental-mobile.jpg";
import skincareDesktop from "@/assets/demos/skincare-desktop.jpg";
import skincareMobile from "@/assets/demos/skincare-mobile.jpg";
import { DEMOS_PATH } from "@/config/demos";

type Shot = { src: StaticImageData; alt: string };

export type DemoSite = {
  /** The kind of site, as we sell it. */
  kind: string;
  name: string;
  summary: string;
  features: readonly string[];
  href: string;
  /** Shown in the browser frame's address bar. */
  address: string;
  desktop: Shot;
  phone: Shot;
};

/**
 * The "Demo websites" section (home and web development pages): the demo sites from the
 * GetwithUs/demos repo, served under DEMOS_PATH. Screenshots are the live home pages (desktop
 * 1440x900, phone 390x844), taken 21 Dec 2026; retake them when a demo's home page changes.
 */
export const demoSitesSection = {
  title: "Demo websites you can click through",
  lead: "Complete sites we built to show what you get. Open one on your phone or laptop and use it like a customer would.",
  // The demos send one anonymous "demo visited" event (demos repo, src/lib/demo-visit.ts) and
  // nothing a visitor types, so the note promises only the second.
  note: "The businesses are made up. Bookings, orders and payments are pretend, and nothing you type is sent anywhere.",
  open: "Open the live demo",
  newTab: "(opens in a new tab)",
  // No link to the /demos index: this section already shows every demo, and the index has no
  // way back to this site.
} as const;

export const demoSites: readonly DemoSite[] = [
  {
    kind: "Clinic website with booking",
    name: "Ivorine Dental Studio",
    summary:
      "A dental clinic in Dehradun: treatments with prices, the dentists, a smile gallery, and booking an appointment in a few taps.",
    features: [
      "Online appointment booking",
      "Treatments with fees and EMI",
      "WhatsApp assistant",
      "Built for phones first",
    ],
    href: `${DEMOS_PATH}/dental-clinic`,
    address: "getwithus.in/demos/dental-clinic",
    desktop: { src: dentalDesktop, alt: "The Ivorine Dental Studio demo home page on a laptop" },
    phone: { src: dentalMobile, alt: "The Ivorine Dental Studio demo home page on a phone" },
  },
  {
    kind: "Online shop",
    name: "Oruvi Skin",
    summary:
      "A skincare brand's store: shop by skin concern, product pages, a cart with coupons, checkout and order tracking.",
    features: [
      "Cart, coupons and checkout",
      "Order tracking",
      "Owner dashboard for orders and stock",
      "Skin quiz that suggests a routine",
    ],
    href: `${DEMOS_PATH}/skincare`,
    address: "getwithus.in/demos/skincare",
    desktop: { src: skincareDesktop, alt: "The Oruvi Skin demo shop's home page on a laptop" },
    phone: { src: skincareMobile, alt: "The Oruvi Skin demo shop's home page on a phone" },
  },
];
