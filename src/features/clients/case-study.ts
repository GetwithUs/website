import { site } from "@/config/site";
import type { ClientView } from "@/features/clients/types";

/** The heading the case-study page puts above the project brief. */
export const OVERVIEW_HEADING = "Project Overview";

const ATX_HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** Heading text compared loosely: no emphasis marks, no trailing colon, any letter case. */
function sameHeading(text: string, heading: string): boolean {
  const normal = (value: string) =>
    value.replace(/[*_]/g, "").trim().replace(/:$/, "").trim().toLowerCase();
  return normal(text) === normal(heading);
}

/**
 * The markdown without its opening heading when that heading is `heading`, so a page that
 * already renders the same heading above it does not show it twice. Anything else is
 * returned unchanged.
 */
export function withoutLeadingHeading(markdown: string, heading: string): string {
  const lines = markdown.split(/\r?\n/);
  let first = 0;
  while (first < lines.length && lines[first].trim() === "") first++;
  const line = lines[first] ?? "";
  const atx = ATX_HEADING.exec(line);
  let length = 0;
  if (atx && sameHeading(atx[1], heading)) length = 1;
  else if (SETEXT_UNDERLINE.test(lines[first + 1] ?? "") && sameHeading(line, heading)) length = 2;
  if (length === 0) return markdown;
  return lines
    .slice(first + length)
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "");
}

/** The first paragraph of a markdown text that is not a heading, as plain text. */
function firstParagraph(markdown: string): string {
  // Briefs saved from Windows end lines with \r\n; without this the blank lines between
  // blocks are not found and the heading and several paragraphs run together.
  const blocks = markdown.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim() !== "");
    if (lines.length === 0) continue;
    if (ATX_HEADING.test(lines[0])) continue;
    if (lines.length === 2 && SETEXT_UNDERLINE.test(lines[1])) continue;
    const text = lines
      // List and quote markers at the start of each line.
      .map((entry) => entry.replace(/^\s*(?:>\s?)*(?:(?:[-*+]|\d+[.)])\s+)?/, ""))
      .join(" ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/[*_`~]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text;
  }
  return "";
}

/** The text as a sentence: trimmed, with a full stop when it has no closing punctuation. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return !trimmed || /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

const MAX_DESCRIPTION = 160;

/** Cut at a word boundary to at most `max` characters, marking the cut with "...". */
function clamp(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}...`;
}

/**
 * The meta description for a case study, from what the admin wrote: the tagline and the
 * first paragraph of the brief (its headings skipped), plus a line naming the client and
 * industry when those two are short, cut to 160 characters at a word.
 */
export function caseStudyDescription(
  client: Pick<ClientView, "name" | "industry" | "tagline" | "projectBrief">,
): string {
  const summary = [sentence(client.tagline), sentence(firstParagraph(client.projectBrief))]
    .filter(Boolean)
    .join(" ");
  const industry = client.industry.trim();
  const about = `What ${site.name} built for ${client.name.trim()}${industry ? ` (${industry})` : ""}, and why.`;
  return clamp(
    summary.length >= 100 ? summary : [summary, about].filter(Boolean).join(" "),
    MAX_DESCRIPTION,
  );
}
