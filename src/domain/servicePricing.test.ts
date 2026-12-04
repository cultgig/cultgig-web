import { describe, expect, it } from "vitest";
import { isMoreThanOneBandFromTypical } from "./servicePricing";
import { starterServiceTemplates } from "./serviceTemplates";

describe("service pricing hints", () => {
  it("only flags service prices more than one band away", () => {
    expect(isMoreThanOneBandFromTypical(1_000_000, "under_5k")).toBe(false);
    expect(isMoreThanOneBandFromTypical(1_500_000, "under_5k")).toBe(true);
    expect(isMoreThanOneBandFromTypical(400_000, "above_50k")).toBe(true);
    expect(isMoreThanOneBandFromTypical(1_500_000, "unknown")).toBe(false);
  });

  it("offers three price-free starter templates for every category", () => {
    expect(starterServiceTemplates("music-and-bands")).toHaveLength(3);
    expect(starterServiceTemplates("tattoo-artists")).toHaveLength(3);
    for (const template of starterServiceTemplates("photography-and-videography")) {
      expect(Object.keys(template).sort()).toEqual(["inclusions", "title"]);
      expect(template.inclusions.length).toBeGreaterThan(0);
    }
  });
});
