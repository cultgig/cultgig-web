import { expect, test, type Page } from "@playwright/test";
import { open, settled } from "./support";

/** The journeys that must never break, against the demo backend. */

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpOnQAAAABJRU5ErkJggg==", "base64");

const next = (page: Page) => page.getByRole("button", { name: "Next" }).click();
const heading = (page: Page, name: string | RegExp) => expect(page.getByRole("heading", { name })).toBeVisible();

async function addLink(page: Page, title: string, url: string) {
  await page.getByRole("button", { name: /^Add (work|your first item)$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What are you adding?").selectOption("link");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Link", { exact: true }).fill(url);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Add link" }).click();
  await expect(dialog).toBeHidden();
}

test("the sign-in screen renders", async ({ page }) => {
  await open(page, { path: "/sign-in" });
  await heading(page, /sign in|welcome/i);
  await expect(page.getByText("Rhea Kapoor")).toBeVisible();
});

test("an artist adds a package and a portfolio link", async ({ page }) => {
  await open(page, { path: "/artist/services", user: "demo-artist-rhea" });
  await page.getByRole("button", { name: "Add package" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Package title").fill("Smoke test set");
  await dialog.getByLabel("Base price").fill("15000");
  await dialog.getByLabel("Description").fill("A short acoustic set for the smoke test.");
  await dialog.getByRole("button", { name: "Add package" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Smoke test set")).toBeVisible();

  await page.goto("/artist/portfolio");
  await settled(page);
  await addLink(page, "Smoke test video", "https://vimeo.com/123456");
  await expect(page.getByLabel("Title for Smoke test video").or(page.getByText("Smoke test video")).first()).toBeVisible();
});

test("an artist applies to a gig", async ({ page }) => {
  await open(page, { path: "/artist/gigs/gig-jaipur-mehendi", user: "demo-artist-rhea" });
  await page.getByRole("button", { name: "Apply to this gig" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel(/cover note/i).fill("I play relaxed acoustic sets and know this kind of evening well.");
  await sheet.getByLabel(/your quote/i).fill("20000");
  await expect(sheet.getByRole("status")).toContainText("You receive ₹18,000");
  await sheet.getByRole("button", { name: "Send application" }).click();
  await expect(sheet).toBeHidden();
  await page.goto("/artist/applications");
  await settled(page);
  await expect(page.getByText(/mehendi/i).first()).toBeVisible();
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

  // Quick questions come in three pages; take the first choice for each one.
  for (const part of [1, 2, 3]) {
    await expect(page.getByText(`Questions ${part} of 3`)).toBeVisible();
    for (const group of await page.getByRole("main").locator("fieldset").all()) {
      await group.getByRole("checkbox").or(group.getByRole("radio")).first().click();
    }
    await next(page);
  }

  await page.locator('input[type="file"]').first().setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: "Next" })).toBeEnabled();
  await next(page);

  await page.getByLabel("Tagline").fill("Warm acoustic sets");
  await page.getByLabel("Profile bio").fill("I sing warm acoustic sets for small weddings, house concerts and office evenings across Mumbai.");
  await page.getByRole("group", { name: "Languages" }).getByText("English").click();
  await next(page);

  await page.getByLabel("Service name").fill("One hour set");
  await page.getByLabel("Price (INR)").fill("15000");
  await page.getByRole("button", { name: "Add service" }).click();
  await next(page);
  await next(page); // availability defaults

  for (const consent of await page.getByRole("checkbox").all()) await consent.check();
  await page.getByRole("button", { name: "Complete setup" }).click();
  await expect(page.getByText(/portfolio/i).first()).toBeVisible();

  // Publishing needs three pieces of work.
  await page.goto("/artist/portfolio");
  await settled(page);
  for (const track of [1, 2, 3]) await addLink(page, `Track ${track}`, `https://vimeo.com/${track}`);
  await page.goto("/artist/profile");
  await settled(page);
  await expect(page.getByText("Paused or unpublished")).toBeVisible();
  await page.getByRole("button", { name: "Publish profile" }).click();
  await expect(page.getByText("Published", { exact: true })).toBeVisible();
});
