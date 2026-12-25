/**
 * The cookie choice as the page knows it before first paint. The inline script
 * from consentScript runs in the root layout's <head> (the CSP allows inline
 * scripts, docs/decisions/0002) and sets data-consent on <html>:
 *
 * - "ask": no choice stored yet, so the server-rendered cookie banner shows in
 *   the first paint instead of popping up seconds later, once PostHog has
 *   loaded, as the largest thing on a phone screen (it was the page's LCP);
 * - "granted" or "denied": the stored choice, so the banner stays hidden and
 *   the session recorder is only fetched for a visitor who accepted;
 * - no attribute: analytics is off, or the browser sends Do Not Track or
 *   Global Privacy Control, so there is nothing to ask.
 *
 * While the banner is up and before React has hydrated it, the script also
 * catches a tap on Accept or Decline: it keeps the choice for the analytics
 * client (takeEarlyClick), sets data-consent to "chosen" so the banner hides at
 * once, and sends nothing. It listens on window in the capture phase, ahead of
 * React's own listener on the document: while React is still hydrating, a click
 * on a part it cannot hydrate yet is stopped there and never replayed, so a
 * later listener would never see it. Once the banner has hydrated
 * (CONSENT_READY_ATTRIBUTE) React handles the buttons and the script ignores
 * them.
 *
 * PostHog stays the record of the choice and is still loaded after the page;
 * src/lib/analytics.ts takes over from this attribute.
 */
export const CONSENT_ATTRIBUTE = "data-consent";

/** On the banner's buttons: "accept" or "decline". */
const CONSENT_CHOICE_ATTRIBUTE = "data-consent-choice";

/** Set on <html> once the banner has hydrated and React handles its buttons. */
const CONSENT_READY_ATTRIBUTE = "data-consent-ready";

/** Where the script keeps a choice tapped before hydration. */
const EARLY_CLICK_KEY = "__gwConsentChoice";

export type StoredConsent = "ask" | "granted" | "denied";

/**
 * Where PostHog keeps the choice (posthog-js consent.ts, the default
 * opt_out_capturing_persistence_type): localStorage, "1" for yes and "0" for
 * no, under the opt-out prefix and the project key. Both the <head> script
 * (reading it) and storeDecline (writing an early Decline before PostHog
 * starts) depend on it, so tests/e2e/posthog-consent-key.spec.ts checks it
 * against the real posthog-js build: a posthog-js update that moved the key
 * would fail there instead of silently letting another tab's Accept win.
 */
export const consentStorageKey = (projectKey: string) => `__ph_opt_in_out_${projectKey}`;

/**
 * The script's source: plain ES5 that never throws (storage can be blocked).
 * The yes and no values and the Do Not Track signals are the ones PostHog
 * itself reads (isYesLike, isNoLike, respect_dnt).
 */
export function consentScript(projectKey: string): string {
  const key = JSON.stringify(consentStorageKey(projectKey));
  const attribute = JSON.stringify(CONSENT_ATTRIBUTE);
  const choice = JSON.stringify(`[${CONSENT_CHOICE_ATTRIBUTE}]`);
  const choiceAttribute = JSON.stringify(CONSENT_CHOICE_ATTRIBUTE);
  const ready = JSON.stringify(CONSENT_READY_ATTRIBUTE);
  const early = JSON.stringify(EARLY_CLICK_KEY);
  return `(function(){try{var n=navigator,h=document.documentElement,y=[true,"true",1,"1","yes"],o=["false",0,"0","no",false],s=null,i,c;var d=[n.doNotTrack,n.msDoNotTrack,window.doNotTrack,n.globalPrivacyControl];for(i=0;i<d.length;i++){if(y.indexOf(d[i])>-1)return}try{s=localStorage.getItem(${key})}catch(e){}if(s===null){var m=document.cookie.split("; ");for(i=0;i<m.length;i++){if(m[i].indexOf(${key}+"=")===0)s=decodeURIComponent(m[i].slice(${key}.length+1))}}c=y.indexOf(s)>-1?"granted":o.indexOf(s)>-1?"denied":"ask";h.setAttribute(${attribute},c);if(c==="ask")window.addEventListener("click",function(e){var t=e.target,b=t&&t.closest?t.closest(${choice}):null;if(!b||h.hasAttribute(${ready}))return;window[${early}]=b.getAttribute(${choiceAttribute});h.setAttribute(${attribute},"chosen")},true)}catch(e){}})()`;
}

/** The choice the script found, read back by the analytics client (null when it set none). */
export function storedConsent(): StoredConsent | null {
  if (typeof document === "undefined" || !document.documentElement) return null;
  const value = document.documentElement.getAttribute(CONSENT_ATTRIBUTE);
  return value === "ask" || value === "granted" || value === "denied" ? value : null;
}

/** A tap on Accept (true) or Decline (false) that the script caught before hydration; read once. */
export function takeEarlyClick(): boolean | null {
  if (typeof window === "undefined") return null;
  const store = window as unknown as Record<string, unknown>;
  const value = store[EARLY_CLICK_KEY];
  if (value !== "accept" && value !== "decline") return null;
  delete store[EARLY_CLICK_KEY];
  return value === "accept";
}

/** From now on React handles the banner's buttons. */
export function markConsentReady(): void {
  document.documentElement.setAttribute(CONSENT_READY_ATTRIBUTE, "");
}

/**
 * Stores a Decline where PostHog reads it, before PostHog starts. A Decline on
 * this page then wins over an Accept that another tab stored meanwhile:
 * PostHog starts declined and never sends a cookie-identified event first.
 */
export function storeDecline(projectKey: string): void {
  try {
    localStorage.setItem(consentStorageKey(projectKey), "0");
  } catch {
    // Storage blocked: PostHog keeps the choice in memory for this page.
  }
}
