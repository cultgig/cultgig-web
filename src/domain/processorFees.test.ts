import { describe, expect, it } from "vitest";
import { MAX_DERIVED_PAISE } from "./money";
import { estimateProcessorCostPaise } from "./processorFees";

describe("processor cost estimate", () => {
  it("adds 2% collection and 0.25% transfer, each with 18% GST, in whole paise", () => {
    expect(estimateProcessorCostPaise(1_050_000, 900_000)).toEqual({
      collectionFeePaise: 21_000,
      collectionGstPaise: 3_780,
      transferFeePaise: 2_250,
      transferGstPaise: 405,
      totalProcessorCostPaise: 27_435,
    });
    expect(estimateProcessorCostPaise(0, 0).totalProcessorCostPaise).toBe(0);
  });

  it.each([
    [-1, 0],
    [0, -1],
    [10.5, 0],
    [0, MAX_DERIVED_PAISE + 1],
  ])("refuses amounts that aren't valid paise (%s, %s)", (total, payout) => {
    expect(() => estimateProcessorCostPaise(total, payout)).toThrow("valid paise");
  });
});
