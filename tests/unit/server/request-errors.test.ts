import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestErrorReporter, summarizeRequestError } from "@/server/request-errors";

const WEBHOOK = "https://hooks.example.com/services/T000/B000/xyz";

const request = {
  path: "/blog/some-post?email=jane@example.com&token=abc",
  method: "GET",
  headers: { cookie: "authjs.session-token=secret-session", authorization: "Bearer secret-token" },
};

const context = {
  routerKind: "App Router" as const,
  routePath: "/blog/[slug]",
  routeType: "render" as const,
  renderSource: "server-rendering" as const,
  revalidateReason: undefined,
};

function failure(message = "Cannot read properties of undefined") {
  return Object.assign(new TypeError(message), { digest: "1234567890" });
}

function stubFetch(answer: () => Promise<Response> = async () => new Response("ok")) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sentText(fetchMock: ReturnType<typeof stubFetch>, call = 0): string {
  const init = fetchMock.mock.calls[call]?.[1];
  return (JSON.parse(String(init?.body)) as { text: string }).text;
}

function quiet() {
  return {
    error: vi.spyOn(console, "error").mockImplementation(() => undefined),
    warn: vi.spyOn(console, "warn").mockImplementation(() => undefined),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("summarizeRequestError", () => {
  it("keeps the path without its query string, the route, the digest and the error name", () => {
    expect(summarizeRequestError(failure(), request, context)).toEqual({
      method: "GET",
      path: "/blog/some-post",
      routePath: "/blog/[slug]",
      routeType: "render",
      errorName: "TypeError",
      digest: "1234567890",
      errorMessage: "Cannot read properties of undefined",
    });
  });

  it("drops the query of a full URL and masks email addresses", () => {
    const summary = summarizeRequestError(
      new Error(`duplicate key: (email)=(jane.doe@example.com) ${"x".repeat(400)}`),
      { path: "https://getwithus.in/api/v1/leads?x=1#top", method: "POST" },
      { routePath: "/api/v1/leads", routeType: "route" },
    );
    expect(summary.path).toBe("/api/v1/leads");
    expect(summary.errorMessage).toContain("j***@example.com");
    expect(summary.errorMessage).not.toContain("jane.doe");
    expect(summary.errorMessage.length).toBeLessThanOrEqual(200);
  });

  it("handles thrown values that are not errors", () => {
    const odd = summarizeRequestError(Object.create(null), request, context);
    expect(odd).toMatchObject({ errorName: "object", errorMessage: "" });
    expect(summarizeRequestError("plain string", request, context).errorMessage).toBe(
      "plain string",
    );
  });
});

describe("createRequestErrorReporter", () => {
  it("writes one structured log line with no headers, cookies or query", async () => {
    const { error } = quiet();
    const fetchMock = stubFetch();
    await createRequestErrorReporter({ source: "test" })(failure(), request, context);

    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]?.[0]);
    expect(line).toContain("Server request failed");
    expect(line).toContain("/blog/some-post");
    expect(line).toContain("1234567890");
    expect(line).not.toMatch(/secret-session|secret-token|token=abc|jane/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts a Slack-format alert without personal data when a webhook is set", async () => {
    quiet();
    const fetchMock = stubFetch();
    const report = createRequestErrorReporter({
      webhookUrl: WEBHOOK,
      source: "getwithus.in, production, 1a2b3c4",
    });
    await report(failure(), request, context);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(WEBHOOK);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(JSON.parse(String(init.body)))).toEqual(["text"]);
    const text = sentText(fetchMock);
    expect(text).toContain("Server error on getwithus.in, production, 1a2b3c4");
    expect(text).toContain("GET /blog/some-post (render /blog/[slug])");
    expect(text).toContain("TypeError (digest 1234567890): Cannot read properties of undefined");
    expect(text).not.toMatch(/secret-session|secret-token|token=abc|jane/);
  });

  it("sends at most one alert per route per interval and counts the rest", async () => {
    quiet();
    const fetchMock = stubFetch();
    let time = 0;
    const report = createRequestErrorReporter({
      webhookUrl: WEBHOOK,
      source: "test",
      intervalMs: 60_000,
      now: () => time,
    });

    await report(failure(), request, context);
    time = 10_000;
    await report(failure(), request, context);
    await report(failure(), request, context);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await report(
      failure(),
      { ...request, path: "/api/v1/leads" },
      {
        ...context,
        routePath: "/api/v1/leads",
        routeType: "route",
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    time = 61_000;
    await report(failure(), request, context);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sentText(fetchMock, 2)).toContain("2 more on this route since the last alert.");
  });

  it("escapes Slack control sequences and breaks up Discord mentions", async () => {
    quiet();
    const fetchMock = stubFetch();
    await createRequestErrorReporter({ webhookUrl: WEBHOOK, source: "test" })(
      new Error("<!channel> @everyone @here & more"),
      request,
      context,
    );
    const text = sentText(fetchMock);
    expect(text).toContain("&lt;!channel&gt;");
    expect(text).toContain("&amp; more");
    expect(text).not.toMatch(/@everyone|@here|<!channel>/);
  });

  it("never throws when the webhook fails, answers an error, or hangs", async () => {
    const { warn } = quiet();
    const report = (fetchAnswer: () => Promise<Response>) => {
      stubFetch(fetchAnswer);
      return createRequestErrorReporter({ webhookUrl: WEBHOOK, source: "test", timeoutMs: 20 })(
        failure(),
        request,
        context,
      );
    };

    await expect(report(() => Promise.reject(new TypeError("fetch failed")))).resolves.toBe(
      undefined,
    );
    await expect(report(async () => new Response("no", { status: 500 }))).resolves.toBe(undefined);

    let aborted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(init.signal?.reason);
            });
          }),
      ),
    );
    await expect(
      createRequestErrorReporter({ webhookUrl: WEBHOOK, source: "test", timeoutMs: 20 })(
        failure(),
        request,
        context,
      ),
    ).resolves.toBe(undefined);
    expect(aborted).toBe(true);

    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hooks.example.com");
  });
});
