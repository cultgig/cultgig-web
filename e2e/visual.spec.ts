import { expect, test } from "@playwright/test";
import { open, SCREENS } from "./support";

/*
 * Baselines are rendered by Chromium on Linux; other systems draw text differently.
 * After a deliberate design change: npx playwright test visual --update-snapshots, then look at
 * every image that changed before committing it.
 */
for (const screen of SCREENS) {
  for (const width of [360, 1440]) {
    test(`${screen.name} at ${width}`, async ({ page }) => {
      test.skip(process.platform !== "linux", "baselines are Linux renders");
      await page.setViewportSize({ width, height: 800 });
      await open(page, screen);
      // Lazy images only load once they are near the viewport.
      await page.evaluate(async () => {
        for (const image of document.images) image.loading = "eager";
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        window.scrollTo(0, 0);
      });
      await expect(page).toHaveScreenshot(`${screen.name}-${width}.png`, { fullPage: true });
    });
  }
}
