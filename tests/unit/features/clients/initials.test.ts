import { describe, expect, it } from "vitest";
import { clientInitials } from "@/features/clients/initials";

describe("clientInitials", () => {
  it.each([
    ["MATASREE SUPER MASALE", "MS"],
    ["Matasree Super Masale", "MS"],
    ["Acme", "AC"],
    ["  riverside   bakery ", "RB"],
    ["St. John's Clinic", "SJ"],
    ["7 Hills Foods", "7H"],
    ["Ünal Tekstil", "ÜT"],
    ["---", ""],
  ])("gives %j as %j", (name, initials) => {
    expect(clientInitials(name)).toBe(initials);
  });
});
