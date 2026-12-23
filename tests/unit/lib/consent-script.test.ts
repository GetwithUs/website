import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONSENT_ATTRIBUTE,
  consentScript,
  consentStorageKey,
  storedConsent,
} from "@/lib/consent-script";

const KEY = "phc_test";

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
  const attributes = new Map<string, string>();
  const documentElement = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    getAttribute: (name: string) => attributes.get(name) ?? null,
  };
  vi.stubGlobal("document", { cookie, documentElement });
  vi.stubGlobal("navigator", navigatorValues);
  vi.stubGlobal("window", {});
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

  it("is what the analytics client reads back", () => {
    runScript({ stored: "1" });
    expect(storedConsent()).toBe("granted");
    vi.unstubAllGlobals();
    expect(storedConsent()).toBeNull();
  });
});
