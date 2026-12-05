import { expect, test } from "@playwright/test";
import { open } from "./support";

const rhea = "demo-artist-rhea" as const;

test("the first Tab reaches the skip link, which moves to the content", async ({ page }) => {
  await open(page, { path: "/artist/dashboard", user: rhea });
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main-content$/);
});

test("keyboard focus is always visible", async ({ page }) => {
  await open(page, { path: "/settings", user: rhea });
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return "none";
      const style = getComputedStyle(element);
      return style.outlineStyle !== "none" || style.boxShadow !== "none" ? "visible" : element.outerHTML.slice(0, 120);
    });
    expect(ring).toBe("visible");
  }
});

test("a dialog keeps focus inside and gives it back", async ({ page }) => {
  await open(page, { path: "/artist/services", user: rhea });
  const opener = page.getByRole("button", { name: "Add package" }).first();
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("going offline is announced", async ({ page, context }) => {
  await open(page, { path: "/artist/dashboard", user: rhea });
  await context.setOffline(true);
  await expect(page.getByText("You're offline. Changes won't save until you reconnect.")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("You're offline.")).toBeHidden();
});

test("a screen that fails to load offers a retry and keeps the navigation", async ({ page }) => {
  await open(page, { path: "/artist/dashboard", user: rhea });
  await page.route(/ArtistServicesPage.*\.js$/, (route) => route.abort());
  await page.getByRole("link", { name: "Services" }).first().click();
  await expect(page.getByRole("heading", { name: "This screen ran into a problem" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Artist workspace" })).toBeVisible();
});

test("the analytics question never covers the workspace navigation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem("cultgig.demo.session", JSON.stringify({ userId: "demo-artist-rhea" })));
  await page.goto("/artist/dashboard");
  const banner = page.getByRole("region", { name: "Analytics preferences" });
  await expect(banner).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const [bannerBox, navBox] = [await banner.boundingBox(), await nav.boundingBox()];
  expect(bannerBox!.y + bannerBox!.height).toBeLessThan(navBox!.y);
});

test("a field's error is linked to its input", async ({ page }) => {
  await open(page, { path: "/artist/services", user: rhea });
  await page.getByRole("button", { name: "Add package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^(save|add|create)/i }).last().click();
  const invalid = dialog.locator('[aria-invalid="true"]').first();
  await expect(invalid).toBeVisible();
  const id = await invalid.getAttribute("aria-describedby");
  await expect(page.locator(`[id="${id}"]`)).toHaveRole("alert");
});
