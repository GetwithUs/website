import { describe, expect, it } from "vitest";
import { whatIsMissing } from "@/components/forms/steps/missing";
import StepFrame from "@/components/forms/steps/StepFrame";
import { briefStepSchemas } from "@/features/leads/schema";
import { render } from "./render";

describe("whatIsMissing", () => {
  it("names what each brief step still needs, once each", () => {
    expect(whatIsMissing(briefStepSchemas.services, { services: [] })).toEqual([
      "Choose at least one service.",
    ]);
    expect(
      whatIsMissing(briefStepSchemas.project, { description: "Too short", existingUrl: "" }),
    ).toEqual(["Write at least 40 characters so we understand the project."]);
    expect(whatIsMissing(briefStepSchemas.budget, { budgetRange: "", timeline: "" })).toEqual([
      "Choose a budget range, or Not sure yet.",
      "Choose a timeline.",
    ]);
  });

  it("is empty once the step validates", () => {
    expect(whatIsMissing(briefStepSchemas.services, { services: ["web-development"] })).toEqual([]);
  });
});

describe("StepFrame", () => {
  const frame = (canContinue: boolean) =>
    render(
      <StepFrame
        title="Budget and timing"
        canContinue={canContinue}
        missing={["Choose a timeline."]}
        onSubmit={() => undefined}
      >
        <p>Fields</p>
      </StepFrame>,
    );

  it("says beside a disabled Continue what is missing, and ties it to the button", () => {
    const html = frame(false);
    const id = /<p id="([^"]+)" class="type-small text-body">Choose a timeline\.<\/p>/.exec(
      html,
    )?.[1];
    expect(id).toBeDefined();
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*aria-describedby="${id}"`));
  });

  it("shows nothing once Continue is enabled", () => {
    const html = frame(true);
    expect(html).not.toContain("Choose a timeline.");
    expect(html).not.toContain("aria-describedby");
  });
});
