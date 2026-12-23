import { describe, expect, it } from "vitest";
import {
  errorSummary,
  fieldErrorsOf,
  MILESTONE_TITLE_MISSING,
  milestoneErrorsFromServer,
  milestoneTitleErrors,
  splitFieldErrors,
} from "@/components/admin/form-errors";
import type { ClientError } from "@/lib/api-client";

const validation: ClientError = {
  code: "VALIDATION_ERROR",
  message: "Check the highlighted fields and try again.",
  details: {
    fieldErrors: { slug: ["Use lowercase letters"], projectUrl: ["Must be an http(s) URL"] },
  },
  requestId: "0f4c2a9e-1111-4111-8111-111111111111",
};

describe("milestoneTitleErrors", () => {
  it("flags blank and whitespace-only titles instead of dropping the rows", () => {
    expect(milestoneTitleErrors([{ title: "Discovery" }, { title: "" }, { title: "   " }])).toEqual(
      [undefined, MILESTONE_TITLE_MISSING, MILESTONE_TITLE_MISSING],
    );
  });

  it("passes a timeline with every title filled, or none at all", () => {
    expect(milestoneTitleErrors([{ title: "Launch" }])).toEqual([undefined]);
    expect(milestoneTitleErrors([])).toEqual([]);
  });
});

describe("milestoneErrorsFromServer", () => {
  it("puts the server's per-row messages (keyed by index) on their rows", () => {
    const error: ClientError = {
      code: "VALIDATION_ERROR",
      message: "Check the highlighted fields and try again.",
      details: { fieldErrors: { "1": ["Too big: expected string to have <=200 characters"] } },
    };
    expect(milestoneErrorsFromServer(error, 3)).toEqual([
      undefined,
      "Check this milestone: Too big: expected string to have <=200 characters",
      undefined,
    ]);
  });

  it("leaves every row alone for an error that is not about one row", () => {
    const error: ClientError = { code: "INTERNAL", message: "Something went wrong." };
    expect(milestoneErrorsFromServer(error, 2)).toEqual([undefined, undefined]);
  });
});

describe("errorSummary", () => {
  it("names the fields the server rejected, minus the ones shown on the form", () => {
    expect(errorSummary(validation)).toBe(
      "Check the highlighted fields and try again. slug: Use lowercase letters; projectUrl: Must be an http(s) URL",
    );
    expect(errorSummary(validation, ["slug"])).toBe(
      "Check the highlighted fields and try again. projectUrl: Must be an http(s) URL",
    );
  });

  it("adds the reference to quote for a server error", () => {
    expect(
      errorSummary({ code: "INTERNAL", message: "Something went wrong.", requestId: "abcdef12-9" }),
    ).toBe("Something went wrong. (reference abcdef12)");
    expect(errorSummary({ code: "NOT_FOUND", message: "That client does not exist." })).toBe(
      "That client does not exist.",
    );
  });
});

describe("fieldErrorsOf", () => {
  it("reads details.fieldErrors, or nothing", () => {
    expect(fieldErrorsOf(validation).slug).toEqual(["Use lowercase letters"]);
    expect(fieldErrorsOf({ code: "CONFLICT", message: "x" })).toEqual({});
  });
});

describe("splitFieldErrors", () => {
  it("puts each field the form shows under that field, and lists the rest", () => {
    const error: ClientError = {
      code: "VALIDATION_ERROR",
      message: "Check the highlighted fields and try again.",
      details: {
        fieldErrors: {
          logoUrl: ["Upload the image here instead of pasting a link.", "second message"],
          coverImageUrl: ["Upload the image here instead of pasting a link."],
          isFeatured: ["Invalid input"],
        },
      },
    };
    expect(splitFieldErrors(error, (field) => field !== "isFeatured")).toEqual({
      inline: {
        logoUrl: "Upload the image here instead of pasting a link.",
        coverImageUrl: "Upload the image here instead of pasting a link.",
      },
      elsewhere: ["isFeatured"],
    });
  });

  it("has nothing inline for an error without field problems", () => {
    expect(splitFieldErrors({ code: "INTERNAL", message: "x" }, () => true)).toEqual({
      inline: {},
      elsewhere: [],
    });
  });
});
