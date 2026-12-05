import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { open, SCREENS } from "./support";

const SITE_DEFAULT_TITLE = "Cultgig — Find the talent behind unforgettable moments";

async function seriousViolations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.slice(0, 3).map((node) => `${v.id}: ${node.target.join(" ")}`));
}

for (const screen of SCREENS) {
  for (const width of [360, 1440]) {
    test(`${screen.name} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, screen);
      expect(await seriousViolations(page)).toEqual([]);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.locator("#main-content"), "the skip link needs a target").toHaveCount(1);
      await expect(page).not.toHaveTitle(SITE_DEFAULT_TITLE);
    });
  }
}
