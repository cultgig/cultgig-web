import { expect, test, type Page } from "@playwright/test";
import { open, settled } from "./support";

/** The journeys that must never break, against the demo backend. */

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpOnQAAAABJRU5ErkJggg==", "base64");

const next = (page: Page) => page.getByRole("button", { name: "Next" }).click();
const heading = (page: Page, name: string | RegExp) => expect(page.getByRole("heading", { name })).toBeVisible();

test("the sign-in screen renders", async ({ page }) => {
  await open(page, { path: "/sign-in" });
  await heading(page, /sign in|welcome/i);
  await expect(page.getByText("Rhea Kapoor")).toBeVisible();
});

test("an artist adds a package and a portfolio link", async ({ page }) => {
  await open(page, { path: "/artist/services", user: "demo-artist-rhea" });
  await page.getByRole("button", { name: "Add package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/title|name/i).first().fill("Smoke test set");
  await dialog.getByLabel(/price/i).first().fill("15000");
  await dialog.getByLabel(/description/i).first().fill("A short acoustic set for the smoke test.");
  await dialog.getByRole("button", { name: /save|add/i }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Smoke test set")).toBeVisible();

  await page.goto("/artist/portfolio");
  await settled(page);
  await page.getByRole("button", { name: /add/i }).first().click();
  const adding = page.getByRole("dialog");
  await adding.getByRole("tab", { name: /link/i }).or(adding.getByRole("button", { name: /link/i })).first().click();
  await adding.getByLabel(/title/i).fill("Smoke test video");
  await adding.getByLabel(/link|url/i).last().fill("https://vimeo.com/123456");
  await adding.getByRole("checkbox").check();
  await adding.getByRole("button", { name: /add|save/i }).last().click();
  await expect(page.getByText("Smoke test video")).toBeVisible();
});

test("an artist applies to a gig", async ({ page }) => {
  await open(page, { path: "/artist/gigs/gig-terrace-acoustic", user: "demo-artist-rhea" });
  await page.getByRole("button", { name: /apply/i }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel(/cover note/i).fill("I play relaxed acoustic sets and know this kind of evening well.");
  await sheet.getByLabel(/your quote/i).fill("20000");
  await expect(sheet.getByRole("status")).toContainText("You receive ₹18,000");
  await sheet.getByRole("button", { name: "Send application" }).click();
  await expect(sheet).toBeHidden();
  await page.goto("/artist/applications");
  await settled(page);
  await expect(page.getByText(/terrace/i).first()).toBeVisible();
});

test("an artist replaces an offer with a new one", async ({ page }) => {
  await open(page, { path: "/messages/conv-zoe-rhea", user: "demo-artist-rhea" });
  await page.getByRole("button", { name: /withdraw/i }).first().click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  if (await confirm.isVisible()) await confirm.getByRole("button", { name: /withdraw/i }).click();
  await page.getByRole("button", { name: "Send offer" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/agreed amount/i).fill("24000");
  await dialog.getByRole("button", { name: "Send offer" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("₹24,000").first()).toBeVisible();
});

test("an artist views earnings", async ({ page }) => {
  await open(page, { path: "/artist/earnings", user: "demo-artist-rohan" });
  await heading(page, /earnings/i);
  await expect(page.getByText(/held|paid|lifetime/i).first()).toBeVisible();
});

test("a new artist goes through onboarding and publishes", async ({ page }) => {
  // A client adding the artist role: the way into onboarding that demo mode offers.
  await open(page, { path: "/artist/dashboard", user: "demo-client-zoe" as never });
  await page.getByRole("button", { name: "Become an artist" }).click();

  await heading(page, "Start with your basics");
  await page.getByLabel(/artist or team name/i).fill("Zoe Sings");
  await page.getByLabel(/primary category/i).click();
  await page.getByRole("option", { name: /singers/i }).click();
  await page.getByLabel(/^city/i).fill("Mumbai");
  await page.getByLabel(/^state/i).fill("Maharashtra");
  await next(page);

  // Quick questions: answer whatever each page asks.
  while (await page.getByRole("heading", { name: "A few quick questions" }).isVisible()) {
    for (const group of await page.locator("main fieldset, section fieldset").all()) {
      const choice = group.getByRole("radio").or(group.getByRole("checkbox")).or(group.getByRole("button"));
      if (await choice.count()) await choice.first().click();
    }
    await next(page);
    await page.waitForLoadState("networkidle");
  }

  await page.locator('input[type="file"]').first().setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: "Next" })).toBeEnabled();
  await next(page);

  await page.getByLabel(/tagline/i).fill("Warm acoustic sets");
  await page.getByLabel(/bio|about/i).first().fill("I sing warm acoustic sets for small weddings, house concerts and office evenings across Mumbai.");
  await page.getByRole("checkbox", { name: "English" }).or(page.getByRole("button", { name: "English" })).first().click();
  await next(page);

  await page.getByLabel(/service name|title/i).first().fill("One hour set");
  await page.getByLabel(/price/i).first().fill("15000");
  await page.getByRole("button", { name: "Add service" }).click();
  await next(page);
  await next(page); // availability defaults

  for (const consent of await page.getByRole("checkbox").all()) await consent.check();
  await page.getByRole("button", { name: "Complete setup" }).click();
  await expect(page.getByText(/portfolio/i).first()).toBeVisible();

  // Publishing needs three pieces of work.
  await page.goto("/artist/portfolio");
  await settled(page);
  for (const track of [1, 2, 3]) {
    await page.getByRole("button", { name: /add/i }).first().click();
    const adding = page.getByRole("dialog");
    await adding.getByRole("tab", { name: /link/i }).or(adding.getByRole("button", { name: /link/i })).first().click();
    await adding.getByLabel(/title/i).fill(`Track ${track}`);
    await adding.getByLabel(/link|url/i).last().fill(`https://vimeo.com/${track}`);
    await adding.getByRole("checkbox").check();
    await adding.getByRole("button", { name: /add|save/i }).last().click();
    await expect(adding).toBeHidden();
  }
  await page.goto("/artist/profile");
  await settled(page);
  await page.getByRole("button", { name: /publish/i }).first().click();
  await expect(page.getByText(/live|published/i).first()).toBeVisible();
});
