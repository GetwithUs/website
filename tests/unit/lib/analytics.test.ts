import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AnalyticsModule from "@/lib/analytics";

const publicEnv = vi.hoisted(() => ({
  posthogKey: "phc_test" as string | undefined,
  posthogRegion: "us" as const,
}));
vi.mock("@/config/public-env", () => ({ publicEnv }));

const posthog = vi.hoisted(() => ({
  config: { __extensionClasses: {} as Record<string, unknown> },
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  alias: vi.fn(),
  set_config: vi.fn(),
  get_property: vi.fn((): unknown => undefined),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  get_explicit_consent_status: vi.fn((): "pending" | "granted" | "denied" => "pending"),
}));
// Stand-ins for PostHog's extension classes: the parts of the SDK the site downloads.
const extensions = vi.hoisted(() => ({
  AnalyticsExtensions: { autocapture: class Autocapture {}, heatmaps: class Heatmaps {} },
  SessionReplayExtensions: { sessionRecording: class SessionRecording {} },
}));
vi.mock("@/lib/posthog-client", () => ({
  posthog,
  AnalyticsExtensions: extensions.AnalyticsExtensions,
}));
vi.mock("@/lib/posthog-recorder", () => ({
  SessionReplayExtensions: extensions.SessionReplayExtensions,
}));

type Analytics = typeof AnalyticsModule;
type Event = {
  event: string;
  properties: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
  timestamp?: Date;
};
type InitOptions = {
  __extensionClasses: Record<string, unknown>;
  cookieless_mode: string;
  capture_heatmaps: boolean;
  opt_out_capturing_by_default: boolean;
  session_recording: {
    maskAllInputs: boolean;
    maskTextSelector: string;
    maskTextFn: (text: string) => string;
  };
  before_send: (event: Event) => Event | null;
};

const location = {
  href: "https://getwithus.in/contact",
  pathname: "/contact",
  host: "getwithus.in",
  origin: "https://getwithus.in",
};

/** Puts the browser on another page of the site. */
function goTo(path: string) {
  location.href = `https://getwithus.in${path}`;
  location.pathname = new URL(location.href).pathname;
}

/** What the script in <head> found (src/lib/consent-script.ts): data-consent on <html>. */
let storedChoice: string | null = null;
/** The stand-in window, where the <head> script leaves a tap it caught before hydration. */
let browserWindow: Record<string, unknown> = {};
const localStorage = vi.hoisted(() => ({ setItem: vi.fn() }));
const setAttribute = vi.hoisted(() => vi.fn());

/** A fresh copy of the module (its state is per page load), before PostHog has loaded. */
async function loadFresh(): Promise<Analytics> {
  vi.resetModules();
  return import("@/lib/analytics");
}

/** A fresh copy of the module, started in a browser that is already idle. */
async function startFresh(): Promise<Analytics> {
  const analytics = await loadFresh();
  analytics.startAnalytics();
  await vi.waitFor(() => expect(posthog.init).toHaveBeenCalled());
  return analytics;
}

/** The order PostHog's methods were first called in. */
const callOrder = (...mocks: { mock: { invocationCallOrder: number[] } }[]) =>
  mocks.map((mock) => mock.mock.invocationCallOrder[0]);

const initOptions = () => posthog.init.mock.calls[0][1] as InitOptions;

beforeEach(() => {
  goTo("/contact");
  storedChoice = null;
  vi.stubGlobal("document", {
    readyState: "complete",
    documentElement: {
      getAttribute: (name: string) => (name === "data-consent" ? storedChoice : null),
      setAttribute,
    },
  });
  browserWindow = { requestIdleCallback: (run: () => void) => run(), location };
  vi.stubGlobal("window", browserWindow);
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("navigator", {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  publicEnv.posthogKey = "phc_test";
  posthog.get_explicit_consent_status.mockImplementation(() => "pending");
  posthog.get_property.mockImplementation(() => undefined);
  posthog.init.mockImplementation(() => undefined);
});

describe("analytics", () => {
  it("does nothing while the key is unset", async () => {
    publicEnv.posthogKey = undefined;
    vi.resetModules();
    const analytics = await import("@/lib/analytics");
    analytics.startAnalytics();
    analytics.track("form_started", { form: "contact" });
    await Promise.resolve();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(analytics.getConsent()).toEqual({ status: "unavailable", open: false });
  });

  it("counts visitors without cookies until they accept, and opens the banner", async () => {
    const analytics = await startFresh();
    expect(initOptions()).toMatchObject({
      cookieless_mode: "on_reject",
      opt_out_capturing_by_default: true,
    });
    expect(analytics.getConsent()).toEqual({ status: "pending", open: true });
  });

  it("sends events from before PostHog loaded, with the page and time they happened on", async () => {
    vi.resetModules();
    const analytics = await import("@/lib/analytics");
    analytics.track("form_started", { form: "brief" });
    goTo("/about");
    analytics.startAnalytics();
    await vi.waitFor(() =>
      expect(posthog.capture).toHaveBeenCalledWith(
        "form_started",
        {
          form: "brief",
          $current_url: "https://getwithus.in/contact",
          $host: "getwithus.in",
          $pathname: "/contact",
        },
        { timestamp: expect.any(Date) },
      ),
    );
  });

  it("does not ask again once the visitor has chosen", async () => {
    posthog.get_explicit_consent_status.mockImplementation(() => "denied");
    const analytics = await startFresh();
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
  });

  it.each([
    ["Do Not Track", { doNotTrack: "1" }],
    ["Global Privacy Control (Brave)", { globalPrivacyControl: true }],
  ])("offers no choice when the browser sends %s", async (_signal, navigatorValues) => {
    vi.stubGlobal("navigator", navigatorValues);
    posthog.get_explicit_consent_status.mockImplementation(() => "denied");
    const analytics = await startFresh();
    expect(analytics.getConsent()).toEqual({ status: "unavailable", open: false });

    analytics.openConsentSettings();
    analytics.chooseConsent(true);
    expect(analytics.getConsent()).toEqual({ status: "unavailable", open: false });
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();
  });

  it("opts in on Accept and out on Decline, and closes the banner", async () => {
    const analytics = await startFresh();
    const changes = vi.fn();
    analytics.subscribeConsent(changes);

    analytics.chooseConsent(true);
    expect(analytics.getConsent()).toEqual({ status: "granted", open: false });
    await vi.waitFor(() => expect(posthog.opt_in_capturing).toHaveBeenCalled());
    expect(posthog.set_config).toHaveBeenLastCalledWith({ capture_heatmaps: true });

    analytics.openConsentSettings();
    expect(analytics.getConsent()).toEqual({ status: "granted", open: true });

    analytics.chooseConsent(false);
    expect(posthog.opt_out_capturing).toHaveBeenCalled();
    expect(posthog.set_config).toHaveBeenLastCalledWith({ capture_heatmaps: false });
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
    expect(changes).toHaveBeenCalledTimes(3);
  });

  it("ties leads to the visitor only with consent, and a second lead to the same person", async () => {
    const analytics = await startFresh();
    analytics.identifyLead("lead-1");
    expect(posthog.identify).not.toHaveBeenCalled();

    posthog.get_explicit_consent_status.mockImplementation(() => "granted");
    analytics.identifyLead("lead-1");
    expect(posthog.identify).toHaveBeenCalledWith("lead-1");

    posthog.get_property.mockImplementation(() => "identified");
    analytics.identifyLead("lead-2");
    expect(posthog.alias).toHaveBeenCalledWith("lead-2");
    expect(posthog.identify).toHaveBeenCalledTimes(1);
  });

  it("hides inputs and shown-back emails from recordings", async () => {
    const analytics = await startFresh();
    const { session_recording } = initOptions();
    expect(session_recording.maskAllInputs).toBe(true);
    expect(session_recording.maskTextSelector).toBe(`.${analytics.PRIVATE_CLASS}`);
    expect(analytics.PRIVATE_CLASS).toBe("ph-sensitive");
    expect(session_recording.maskTextFn("We sent a code to ana@example.com. Enter it.")).toBe(
      "We sent a code to ***************. Enter it.",
    );
  });

  it("never sends an email address in an event, wherever a click picked it up", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const timestamp = new Date();
    const click: Event = {
      event: "$dead_click",
      timestamp,
      properties: {
        $current_url: "https://getwithus.in/contact",
        $elements_chain: 'h2:text="Thanks, Ana. We wrote to ana@example.com."',
        $elements: [{ tag_name: "h2", $el_text: "Thanks, Ana. We wrote to ana@example.com." }],
      },
    };
    const sent = before_send(click);
    expect(JSON.stringify(sent)).not.toContain("ana@example.com");
    expect(sent?.properties.$elements).toEqual([
      { tag_name: "h2", $el_text: "Thanks, Ana. We wrote to ***************." },
    ]);
    expect(sent?.timestamp).toBe(timestamp);
  });

  it("never sends events or recordings from the team's admin pages", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const admin: Event = {
      event: "$pageview",
      properties: { $current_url: "https://getwithus.in/admin/leads" },
    };
    const page: Event = {
      event: "$pageview",
      properties: { $current_url: "https://getwithus.in/about" },
    };
    expect(before_send(admin)).toBeNull();
    expect(before_send(page)).toEqual(page);

    // Recording data has no page address: the page the browser is on decides.
    const snapshot: Event = { event: "$snapshot", properties: { $snapshot_data: [] } };
    expect(before_send(snapshot)).toBe(snapshot);
    goTo("/admin/leads");
    expect(before_send(snapshot)).toBeNull();
  });

  it("runs heatmaps only for visitors who accepted", async () => {
    await startFresh();
    expect(initOptions().capture_heatmaps).toBe(false);
    expect(posthog.set_config).not.toHaveBeenCalled();

    vi.clearAllMocks();
    posthog.get_explicit_consent_status.mockImplementation(() => "granted");
    await startFresh();
    expect(posthog.set_config).toHaveBeenCalledWith({ capture_heatmaps: true });
  });

  it("takes admin pages out of heatmap data sent from a public page", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const point = [{ x: 10, y: 20, type: "click" }];
    const mixed: Event = {
      event: "$$heatmap",
      properties: {
        $current_url: "https://getwithus.in/about",
        $heatmap_data: {
          "https://getwithus.in/admin/leads?q=ana": point,
          "https://getwithus.in/about": point,
        },
      },
    };
    expect(before_send(mixed)?.properties.$heatmap_data).toEqual({
      "https://getwithus.in/about": point,
    });

    const adminOnly: Event = {
      event: "$$heatmap",
      properties: {
        $current_url: "https://getwithus.in/about",
        $heatmap_data: { "https://getwithus.in/admin/leads": point },
      },
    };
    expect(before_send(adminOnly)).toBeNull();
  });

  it("removes an admin page noted as the page before a public one", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const fromAdmin: Event = {
      event: "$pageview",
      properties: {
        $current_url: "https://getwithus.in/about",
        $pathname: "/about",
        $prev_pageview_pathname: "/admin/leads/11111111-1111-4111-8111-111111111111",
        $prev_pageview_id: "pv-admin",
        $prev_pageview_duration: 42,
        $prev_pageview_max_scroll: 900,
      },
    };
    expect(before_send(fromAdmin)?.properties).toEqual({
      $current_url: "https://getwithus.in/about",
      $pathname: "/about",
    });

    const fromPublic: Event = {
      event: "$pageview",
      properties: {
        $current_url: "https://getwithus.in/about",
        $prev_pageview_pathname: "/contact",
      },
    };
    expect(before_send(fromPublic)).toEqual(fromPublic);
  });

  it("removes a session that began on an admin page, also from person properties", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const event: Event = {
      event: "contact_clicked",
      properties: {
        $current_url: "https://getwithus.in/contact",
        channel: "email",
        $session_entry_url: "https://getwithus.in/admin/leads?q=ana",
        $session_entry_pathname: "/admin/leads",
        $session_entry_referrer: "$direct",
        $referrer: "https://getwithus.in/admin/leads/11111111-1111-4111-8111-111111111111",
      },
      $set_once: { $pathname: "/admin/leads", $initial_pathname: "/about" },
    };
    const sent = before_send(event);
    expect(sent?.properties).toEqual({
      $current_url: "https://getwithus.in/contact",
      channel: "email",
    });
    expect(sent?.$set_once).toEqual({ $initial_pathname: "/about" });
    expect(JSON.stringify(sent)).not.toContain("/admin");
  });

  it("only reads addresses as admin pages, not words or look-alike paths", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const event: Event = {
      event: "$autocapture",
      properties: {
        $current_url: "https://getwithus.in/about",
        $el_text: "admin",
        $prev_pageview_pathname: "/administrator",
      },
    };
    expect(before_send(event)).toEqual(event);
  });

  it("hides email addresses in URLs (%40) and in keys, and leaves the rest of the URL", async () => {
    await startFresh();
    const { before_send } = initOptions();
    const event: Event = {
      event: "$$heatmap",
      properties: {
        $current_url: "https://getwithus.in/start?email=ana%40example.com&utm_source=mail",
        $heatmap_data: { "https://getwithus.in/start?email=ana@example.com": [] },
      },
    };
    const sent = before_send(event);
    expect(JSON.stringify(sent)).not.toMatch(/ana(@|%40)example/);
    expect(sent?.properties.$current_url).toBe(
      "https://getwithus.in/start?email=*****************&utm_source=mail",
    );
    expect(Object.keys(sent?.properties.$heatmap_data as object)).toEqual([
      "https://getwithus.in/start?email=***************",
    ]);
  });

  it("downloads PostHog's slim build with the analytics parts, and no recorder before consent", async () => {
    await startFresh();
    expect(initOptions().__extensionClasses).toEqual(extensions.AnalyticsExtensions);
    expect(initOptions().__extensionClasses).not.toHaveProperty("sessionRecording");
  });

  it("adds the recorder on Accept, before opting in, so recording can start", async () => {
    const analytics = await startFresh();
    analytics.chooseConsent(true);
    await vi.waitFor(() => expect(posthog.opt_in_capturing).toHaveBeenCalled());
    expect(posthog.set_config).toHaveBeenCalledWith({
      __extensionClasses: expect.objectContaining(extensions.SessionReplayExtensions),
    });
    const [addRecorder, optIn] = callOrder(posthog.set_config, posthog.opt_in_capturing);
    expect(addRecorder).toBeLessThan(optIn);
  });

  it("records a visitor who accepted on an earlier visit from the start", async () => {
    storedChoice = "granted";
    posthog.get_explicit_consent_status.mockImplementation(() => "granted");
    await startFresh();
    expect(initOptions().__extensionClasses).toEqual({
      ...extensions.AnalyticsExtensions,
      ...extensions.SessionReplayExtensions,
    });
  });

  it("opens the banner before PostHog loads when no choice is stored", async () => {
    storedChoice = "ask";
    const analytics = await loadFresh();
    expect(analytics.getConsent()).toEqual({ status: "pending", open: true });

    storedChoice = "denied";
    expect((await loadFresh()).getConsent()).toEqual({ status: "unavailable", open: false });
  });

  it.each([
    [true, "granted"],
    [false, "denied"],
  ] as const)(
    "keeps a choice made before PostHog loads (accept: %s), sending nothing until it has",
    async (accept, status) => {
      storedChoice = "ask";
      const analytics = await loadFresh();
      analytics.track("form_started", { form: "contact" });
      analytics.chooseConsent(accept);
      expect(analytics.getConsent()).toEqual({ status, open: false });
      expect(posthog.init).not.toHaveBeenCalled();

      analytics.startAnalytics();
      const chosen = accept ? posthog.opt_in_capturing : posthog.opt_out_capturing;
      await vi.waitFor(() => expect(chosen).toHaveBeenCalled());
      expect(accept ? posthog.opt_out_capturing : posthog.opt_in_capturing).not.toHaveBeenCalled();
      // The event from before the choice goes out first, as it would have then (no cookies).
      const [captured, applied] = callOrder(posthog.capture, chosen);
      expect(captured).toBeLessThan(applied);
      expect(analytics.getConsent()).toEqual({ status, open: false });
    },
  );

  it("never lets a slower Accept override a Decline that came after it", async () => {
    const analytics = await startFresh();
    analytics.chooseConsent(true);
    analytics.chooseConsent(false);
    await vi.waitFor(() => expect(posthog.opt_out_capturing).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
  });

  it("closes the banner when PostHog cannot load", async () => {
    storedChoice = "ask";
    posthog.init.mockImplementation(() => {
      throw new Error("blocked");
    });
    const analytics = await startFresh();
    await vi.waitFor(() =>
      expect(analytics.getConsent()).toEqual({ status: "unavailable", open: false }),
    );
  });

  it("lets a Decline on this page win over an Accept another tab stored before PostHog loaded", async () => {
    storedChoice = "ask";
    const analytics = await loadFresh();
    analytics.chooseConsent(false);
    // Meanwhile the visitor accepted in another tab: PostHog would read "granted".
    posthog.get_explicit_consent_status.mockImplementation(() => "granted");
    analytics.startAnalytics();
    await vi.waitFor(() => expect(posthog.opt_out_capturing).toHaveBeenCalled());
    // The Decline is stored where PostHog reads it before PostHog starts, so it starts declined.
    expect(localStorage.setItem).toHaveBeenCalledWith("__ph_opt_in_out_phc_test", "0");
    const [stored, started] = callOrder(localStorage.setItem, posthog.init);
    expect(stored).toBeLessThan(started);
    expect(initOptions().__extensionClasses).not.toHaveProperty("sessionRecording");
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();
    expect(posthog.set_config).not.toHaveBeenCalledWith({ capture_heatmaps: true });
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
  });

  it("keeps a Decline another tab stored over an Accept made here before PostHog loaded", async () => {
    storedChoice = "ask";
    const analytics = await loadFresh();
    analytics.chooseConsent(true);
    posthog.get_explicit_consent_status.mockImplementation(() => "denied");
    analytics.startAnalytics();
    await vi.waitFor(() => expect(posthog.opt_out_capturing).toHaveBeenCalled());
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
  });

  it("applies a tap the <head> script caught before this module loaded", async () => {
    storedChoice = "ask";
    browserWindow.__gwConsentChoice = "decline";
    const analytics = await loadFresh();
    expect(analytics.getConsent()).toEqual({ status: "denied", open: false });
    expect(browserWindow.__gwConsentChoice).toBeUndefined();
    analytics.startAnalytics();
    await vi.waitFor(() => expect(posthog.opt_out_capturing).toHaveBeenCalled());
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();
  });

  it("applies a tap caught after this module loaded once the banner hydrates, then hands over", async () => {
    storedChoice = "ask";
    const analytics = await loadFresh();
    expect(analytics.getConsent()).toEqual({ status: "pending", open: true });
    browserWindow.__gwConsentChoice = "accept";
    analytics.pickUpEarlyClick();
    expect(analytics.getConsent()).toEqual({ status: "granted", open: false });
    expect(setAttribute).toHaveBeenCalledWith("data-consent-ready", "");
    expect(posthog.init).not.toHaveBeenCalled();
  });

  it("counts a tap once when both React and the <head> script report it", async () => {
    // A tap during hydration can reach the banner's onClick and the <head> script's listener.
    storedChoice = "ask";
    const analytics = await startFresh();
    browserWindow.__gwConsentChoice = "decline";
    analytics.chooseConsent(false);
    analytics.pickUpEarlyClick();
    expect(posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
    expect(posthog.set_config).toHaveBeenCalledTimes(1);

    // An Accept reported twice also opts in once.
    analytics.openConsentSettings();
    browserWindow.__gwConsentChoice = "accept";
    analytics.chooseConsent(true);
    analytics.pickUpEarlyClick();
    await vi.waitFor(() => expect(posthog.opt_in_capturing).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posthog.opt_in_capturing).toHaveBeenCalledTimes(1);
  });
});
