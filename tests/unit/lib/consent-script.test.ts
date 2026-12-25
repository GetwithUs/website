import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONSENT_ATTRIBUTE,
  consentScript,
  consentStorageKey,
  storeDecline,
  storedConsent,
  takeEarlyClick,
} from "@/lib/consent-script";

const KEY = "phc_test";

type ClickTarget = {
  closest: (selector: string) => { getAttribute: (name: string) => string } | null;
};
let clickHandler: ((event: { target: ClickTarget }) => void) | null = null;
/** The third argument the click listener was added with (true: the capture phase). */
let clickCapture: unknown;
let browserWindow: Record<string, unknown> = {};
let attributes = new Map<string, string>();

/** A tap on an element inside the page; `choice` is the button's data-consent-choice, if it is one. */
function tap(choice: string | null) {
  clickHandler?.({
    target: {
      closest: (selector) =>
        selector === "[data-consent-choice]" && choice ? { getAttribute: () => choice } : null,
    },
  });
}

/** Runs the <head> script in a stand-in browser and returns the attribute it left on <html>. */
function runScript({
  stored,
  cookie = "",
  navigatorValues = {},
  storageBlocked = false,
}: {
  stored?: string;
  cookie?: string;
  navigatorValues?: Record<string, unknown>;
  storageBlocked?: boolean;
}): string | null {
  attributes = new Map<string, string>();
  clickHandler = null;
  clickCapture = undefined;
  // On window, not the document: React stops some clicks at the document while it hydrates.
  browserWindow = {
    addEventListener: (name: string, handler: typeof clickHandler, capture: unknown) => {
      if (name !== "click") return;
      clickHandler = handler;
      clickCapture = capture;
    },
  };
  const documentElement = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    hasAttribute: (name: string) => attributes.has(name),
  };
  vi.stubGlobal("document", { cookie, documentElement });
  vi.stubGlobal("navigator", navigatorValues);
  vi.stubGlobal("window", browserWindow);
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => {
      if (storageBlocked) throw new Error("SecurityError");
      return name === consentStorageKey(KEY) ? (stored ?? null) : null;
    },
  });
  new Function(consentScript(KEY))();
  return attributes.get(CONSENT_ATTRIBUTE) ?? null;
}

afterEach(() => vi.unstubAllGlobals());

describe("consent script", () => {
  it("reads the choice where PostHog stores it", () => {
    expect(consentStorageKey(KEY)).toBe("__ph_opt_in_out_phc_test");
  });

  it("asks a visitor who has not chosen yet", () => {
    expect(runScript({})).toBe("ask");
  });

  it("finds an earlier Accept or Decline, so the banner stays hidden", () => {
    expect(runScript({ stored: "1" })).toBe("granted");
    expect(runScript({ stored: "0" })).toBe("denied");
  });

  it("falls back to a cookie when storage is blocked or empty", () => {
    const cookie = `other=1; ${consentStorageKey(KEY)}=0`;
    expect(runScript({ cookie, storageBlocked: true })).toBe("denied");
    expect(runScript({ cookie: `${consentStorageKey(KEY)}=1` })).toBe("granted");
    expect(runScript({ storageBlocked: true })).toBe("ask");
  });

  it.each([
    ["Do Not Track", { doNotTrack: "1" }],
    ["Global Privacy Control", { globalPrivacyControl: true }],
  ])("asks nothing when the browser sends %s", (_signal, navigatorValues) => {
    expect(runScript({ navigatorValues })).toBeNull();
    expect(runScript({ navigatorValues, stored: "1" })).toBeNull();
  });

  it("catches a tap on Accept or Decline before hydration, hides the banner, and sends nothing", () => {
    expect(runScript({})).toBe("ask");
    // In the capture phase on window, so it runs before React's listener on the document.
    expect(clickCapture).toBe(true);
    tap(null);
    expect(attributes.get(CONSENT_ATTRIBUTE)).toBe("ask");
    tap("decline");
    expect(attributes.get(CONSENT_ATTRIBUTE)).toBe("chosen");
    expect(browserWindow.__gwConsentChoice).toBe("decline");
    expect(takeEarlyClick()).toBe(false);
    // Read once: the analytics client applies it a single time.
    expect(takeEarlyClick()).toBeNull();
  });

  it("leaves the buttons to React once the banner has hydrated, and listens only while asking", () => {
    runScript({});
    attributes.set("data-consent-ready", "");
    tap("accept");
    expect(takeEarlyClick()).toBeNull();

    runScript({ stored: "1" });
    expect(clickHandler).toBeNull();
  });

  it("stores a Decline where PostHog reads it", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem });
    storeDecline(KEY);
    expect(setItem).toHaveBeenCalledWith("__ph_opt_in_out_phc_test", "0");
    vi.stubGlobal("localStorage", {
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(() => storeDecline(KEY)).not.toThrow();
  });

  it("is what the analytics client reads back", () => {
    runScript({ stored: "1" });
    expect(storedConsent()).toBe("granted");
    vi.unstubAllGlobals();
    expect(storedConsent()).toBeNull();
  });
});
