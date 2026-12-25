import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CASE_STUDY_PAGES } from "@/features/clients/service";

describe("CASE_STUDY_PAGES", () => {
  it("names the case study page's real file path, route group included", () => {
    // revalidatePath with a route pattern matches nothing if the pattern skips the group.
    expect(existsSync(`src/app${CASE_STUDY_PAGES}/page.tsx`)).toBe(true);
  });
});
