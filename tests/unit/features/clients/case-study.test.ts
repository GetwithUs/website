import { describe, expect, it } from "vitest";
import {
  caseStudyDescription,
  OVERVIEW_HEADING,
  withoutLeadingHeading,
} from "@/features/clients/case-study";

describe("withoutLeadingHeading", () => {
  it.each([
    "## Project Overview\n\nMatasree needed a catalogue.",
    "\n# project overview\nMatasree needed a catalogue.",
    "### **Project Overview:** ##\n\nMatasree needed a catalogue.",
    "Project Overview\n================\n\nMatasree needed a catalogue.",
    "Project overview\n---\nMatasree needed a catalogue.",
  ])("drops an opening heading the page already shows: %j", (markdown) => {
    expect(withoutLeadingHeading(markdown, OVERVIEW_HEADING)).toBe("Matasree needed a catalogue.");
  });

  it("keeps any other opening, and the same heading further down", () => {
    const other = "## The challenge\n\nText.\n\n## Project Overview\n\nMore.";
    expect(withoutLeadingHeading(other, OVERVIEW_HEADING)).toBe(other);
    const paragraph = "Project Overview of the build, in one line.\n\nText.";
    expect(withoutLeadingHeading(paragraph, OVERVIEW_HEADING)).toBe(paragraph);
    expect(withoutLeadingHeading("", OVERVIEW_HEADING)).toBe("");
  });
});

describe("caseStudyDescription", () => {
  const matasree = {
    name: "MATASREE SUPER MASALE",
    industry: "Spices",
    tagline: "",
    projectBrief:
      "## Project Overview\n\nMatasree is a family spice brand that needed an online catalogue, with **orders** over [WhatsApp](https://wa.me).\n\n## What we built\n\nA catalogue.",
  };

  it("uses the brief's first paragraph as plain text, and names the client when short", () => {
    expect(caseStudyDescription(matasree)).toBe(
      "Matasree is a family spice brand that needed an online catalogue, with orders over WhatsApp. What GetwithUs built for MATASREE SUPER MASALE (Spices), and why.",
    );
  });

  it("leads with the tagline and stays within 160 characters, cut at a word", () => {
    const description = caseStudyDescription({
      ...matasree,
      tagline: "An online store for a family spice brand in Uttarakhand",
      projectBrief: `- ${"Catalogue, orders and stock in one place for every outlet. ".repeat(4)}`,
    });
    expect(
      description.startsWith(
        "An online store for a family spice brand in Uttarakhand. Catalogue, orders",
      ),
    ).toBe(true);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(description.endsWith("...")).toBe(true);
    expect(description).not.toMatch(/\s\.\.\.$/);
  });

  it("reads a brief saved with Windows line endings the same way", () => {
    const windows = { ...matasree, projectBrief: matasree.projectBrief.replace(/\n/g, "\r\n") };
    expect(windows.projectBrief).toContain("\r\n\r\n");
    expect(caseStudyDescription(windows)).toBe(caseStudyDescription(matasree));
    expect(withoutLeadingHeading("## Project Overview\r\n\r\nText.", OVERVIEW_HEADING)).toBe(
      "Text.",
    );
  });

  it("still says something useful with no tagline or brief", () => {
    expect(caseStudyDescription({ ...matasree, projectBrief: "" })).toBe(
      "What GetwithUs built for MATASREE SUPER MASALE (Spices), and why.",
    );
    expect(caseStudyDescription({ ...matasree, industry: " ", projectBrief: "" })).toBe(
      "What GetwithUs built for MATASREE SUPER MASALE, and why.",
    );
  });
});
