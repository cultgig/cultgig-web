const PRICE_BAND_INDEX = {
  under_5k: 0,
  "5k_to_15k": 1,
  "15k_to_50k": 2,
  above_50k: 3,
} as const;

export function isMoreThanOneBandFromTypical(
  pricePaise: number,
  typicalPriceBand: unknown,
): boolean {
  if (!Number.isInteger(pricePaise) || pricePaise < 0 || typeof typicalPriceBand !== "string") {
    return false;
  }
  const expected = PRICE_BAND_INDEX[typicalPriceBand as keyof typeof PRICE_BAND_INDEX];
  if (expected === undefined) return false;
  const actual = pricePaise < 500_000
    ? 0
    : pricePaise < 1_500_000
      ? 1
      : pricePaise < 5_000_000
        ? 2
        : 3;
  return Math.abs(actual - expected) > 1;
}
