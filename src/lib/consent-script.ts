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
 * It only reads. PostHog stays the record of the choice and is still loaded
 * after the page; src/lib/analytics.ts takes over from this attribute.
 */
export const CONSENT_ATTRIBUTE = "data-consent";

export type StoredConsent = "ask" | "granted" | "denied";

/**
 * Where PostHog keeps the choice (posthog-js consent.ts, the default
 * opt_out_capturing_persistence_type): localStorage, "1" for yes and "0" for
 * no, under the opt-out prefix and the project key. If a future posthog-js
 * stored it elsewhere, a returning visitor would see the banner until PostHog
 * loads and closes it; nothing would be tracked differently.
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
  return `(function(){try{var n=navigator,y=[true,"true",1,"1","yes"],o=["false",0,"0","no",false],s=null,i;var d=[n.doNotTrack,n.msDoNotTrack,window.doNotTrack,n.globalPrivacyControl];for(i=0;i<d.length;i++){if(y.indexOf(d[i])>-1)return}try{s=localStorage.getItem(${key})}catch(e){}if(s===null){var m=document.cookie.split("; ");for(i=0;i<m.length;i++){if(m[i].indexOf(${key}+"=")===0)s=decodeURIComponent(m[i].slice(${key}.length+1))}}document.documentElement.setAttribute(${attribute},y.indexOf(s)>-1?"granted":o.indexOf(s)>-1?"denied":"ask")}catch(e){}})()`;
}

/** The choice the script found, read back by the analytics client (null when it set none). */
export function storedConsent(): StoredConsent | null {
  if (typeof document === "undefined" || !document.documentElement) return null;
  const value = document.documentElement.getAttribute(CONSENT_ATTRIBUTE);
  return value === "ask" || value === "granted" || value === "denied" ? value : null;
}
