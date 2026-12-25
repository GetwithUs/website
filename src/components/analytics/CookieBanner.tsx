"use client";

import Link from "next/link";
import { useLayoutEffect, useSyncExternalStore } from "react";
import Button from "@/components/ui/Button";
import { publicEnv } from "@/config/public-env";
import {
  chooseConsent,
  getConsent,
  getServerConsent,
  pickUpEarlyClick,
  subscribeConsent,
} from "@/lib/analytics";
import { cn } from "@/lib/cn";

const subscribeNothing = () => () => {};

/** False while rendering on the server and hydrating, true after. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

/**
 * Asks once whether PostHog may use cookies and record visits. Shown only while
 * the visitor has not chosen (or has reopened it from "Cookie settings"), and
 * never while analytics is off or the browser asks not to be tracked. Until a
 * choice, and after "Decline", visits are only counted anonymously without
 * cookies (pages and clicks). Not a dialog: the page stays usable and focus is
 * left where it is. On phones it sits above the Call and WhatsApp buttons (a
 * 132 px stack, see WhatsAppFab) with a small gap, which it would otherwise
 * cover; wider, they sit side by side.
 *
 * It is in the server HTML, hidden unless the script in <head> found no stored
 * choice (data-consent="ask", src/lib/consent-script.ts), so it appears in the
 * first paint. Shown seconds later, once PostHog had loaded, it was the largest
 * thing painted on a phone and so the page's LCP. A tap on Accept or Decline
 * before hydration is caught by that script and applied here once hydrated.
 * After hydration the consent state decides.
 */
export default function CookieBanner() {
  const { status, open } = useSyncExternalStore(subscribeConsent, getConsent, getServerConsent);
  const hydrated = useHydrated();
  // Before paint, so a tap caught before hydration never shows the banner again.
  useLayoutEffect(() => {
    if (publicEnv.posthogKey) pickUpEarlyClick();
  }, []);
  if (!publicEnv.posthogKey) return null;
  if (hydrated && (!open || status === "unavailable")) return null;

  return (
    <section
      aria-labelledby="cookie-banner-title"
      className={cn(
        "fixed inset-x-4 bottom-[calc(152px+env(safe-area-inset-bottom,0px))] z-[60] gap-4 rounded-panel border border-line bg-card p-5 shadow-lift sm:right-auto sm:bottom-[calc(16px+env(safe-area-inset-bottom,0px))] sm:left-5 sm:max-w-[26rem]",
        hydrated ? "grid" : "hidden in-data-[consent=ask]:grid",
      )}
    >
      <h2 id="cookie-banner-title" className="font-display text-lg font-bold text-ink">
        Can we use cookies?
      </h2>
      <p className="type-small text-body">
        They show us how people use this site, including recordings of visits and where people move
        the mouse, so we can improve it. Anything you type in a form is hidden from recordings. If
        you decline, we only count visits and clicks, anonymously and without cookies.{" "}
        <Link
          href="/privacy#cookies-and-tracking"
          className="text-ink underline decoration-line-2 underline-offset-[3px] hover:decoration-ink"
        >
          Privacy policy
        </Link>
      </p>
      <div className="flex flex-wrap gap-3">
        <Button size="sm" data-consent-choice="accept" onClick={() => chooseConsent(true)}>
          Accept
        </Button>
        <Button
          size="sm"
          variant="secondary"
          data-consent-choice="decline"
          onClick={() => chooseConsent(false)}
        >
          Decline
        </Button>
      </div>
    </section>
  );
}
