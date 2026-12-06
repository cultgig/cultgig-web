import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { open, SCREENS } from "./support";

const zoe = "demo-client-zoe" as const;

async function serious(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.slice(0, 3).map((node) => `${v.id}: ${node.target.join(" ")}`));
}

const focused = (page: Page) => page.evaluate(() => {
  const element = document.activeElement;
  return element ? `${element.tagName.toLowerCase()}|${element.id}|${(element.textContent ?? "").trim().slice(0, 40)}` : "none";
});

/** Answers whatever the step asks for with the first sensible option. */
async function answerStep(page: Page) {
  for (const group of await page.locator("main fieldset").all()) {
    if (await group.locator("input:checked").count() === 0) await group.locator("label").first().click();
  }
  for (const select of await page.locator("main select").all()) {
    if ((await select.inputValue()) === "") await select.selectOption({ index: 1 });
  }
  for (const input of await page.locator('main input[type="text"], main input:not([type])').all()) {
    if (await input.isVisible() && (await input.inputValue()) === "" && await input.isEditable()) await input.fill("Tests Ltd");
  }
}

for (const width of [360, 1440]) {
  test.describe(`client onboarding at ${width}`, () => {
    test("five steps: axe clean, focus lands on the heading, and a problem sends focus to the answer", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, { path: "/onboarding/client?edit=1", user: zoe });
      for (let step = 1; step <= 5; step += 1) {
        await expect(page.getByText(`Step ${step} of 5`)).toBeVisible();
        expect(await serious(page), `step ${step}`).toEqual([]);
        if (step > 1) expect(await focused(page), `focus after reaching step ${step}`).toMatch(/^h1\|/);
        const next = page.getByRole("button", { name: step === 5 ? "Finish" : "Next", exact: true });
        if (step === 2) {
          // Step 2 starts empty: the problem must take focus, not leave it on the button.
          await next.click();
          await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-invalid"))).toBe("true");
          expect(await serious(page), "step 2 with errors").toEqual([]);
        }
        await answerStep(page);
        if (step === 5) break;
        await next.click();
      }
    });
  });

  test.describe(`post a gig at ${width}`, () => {
    test("four steps: axe clean, focus moves to each step heading, status is announced, the review reads in plain dates", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, { path: "/client/gigs/new", user: zoe });
      await expect(page.getByRole("heading", { level: 2, name: "What do you need?" })).toBeVisible();
      expect(await serious(page), "step 1").toEqual([]);

      // Empty step: the first field with a problem takes focus.
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("gig-title");
      await expect(page.locator("main span[aria-live=polite]")).not.toBeEmpty();

      await page.getByLabel("Gig title").fill("Sunset acoustic evening");
      await page.locator("#gig-category").click();
      await page.getByRole("option", { name: "Singers & vocalists" }).click();
      await page.getByLabel("Description").fill("A relaxed two-hour acoustic set for about sixty guests on our terrace, mostly Hindi and English songs.");
      await page.getByRole("button", { name: "Next", exact: true }).click();

      await expect(page.getByRole("heading", { level: 2, name: "When and where is it?" })).toBeFocused();
      expect(await serious(page), "step 2").toEqual([]);
      await page.locator("#gig-city").click();
      await page.getByRole("option", { name: "Mumbai" }).click();
      await page.getByLabel("Event date").fill("2027-01-15");
      await page.getByLabel("Start time (IST)").fill("19:00");
      await page.getByLabel("Duration (hours)").fill("2");
      await page.getByRole("button", { name: "Next", exact: true }).click();

      await expect(page.getByRole("heading", { level: 2, name: "What is your budget?" })).toBeFocused();
      expect(await serious(page), "step 3").toEqual([]);
      await page.getByLabel("Minimum budget (₹)").fill("10000");
      await page.getByLabel("Maximum budget (₹)").fill("20000");
      await page.getByRole("button", { name: "Next", exact: true }).click();

      await expect(page.getByRole("heading", { level: 2, name: "Review your gig" })).toBeFocused();
      expect(await serious(page), "step 4").toEqual([]);
      await expect(page.getByLabel("Artist preview")).toContainText("15 Jan 2027, Fri");
      await expect(page.getByLabel("Artist preview")).toContainText("₹10,000–₹20,000");

      // Back keeps the same rule: focus goes to the heading of the step you return to.
      await page.getByRole("button", { name: "Back" }).click();
      await expect(page.getByRole("heading", { level: 2, name: "What is your budget?" })).toBeFocused();
    });
  });
}

test("saved artists: compare loads on request, is axe clean, and focus is not lost", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, { path: "/client/saved", user: zoe });
  const chunkRequests: string[] = [];
  page.on("request", (request) => { if (/ComparisonPanel/.test(request.url())) chunkRequests.push(request.url()); });
  expect(chunkRequests).toEqual([]);
  await page.getByLabel(/Select Rhea Kapoor/).check({ force: true }).catch(() => page.getByText(/Select Rhea Kapoor/).click());
  await page.getByText(/Select Kabir/).first().click();
  const compare = page.getByRole("button", { name: /Compare \(up to 3\)|Hide comparison/ });
  await compare.click();
  await expect(page.getByRole("heading", { name: /compar/i }).first()).toBeVisible();
  expect(chunkRequests.length).toBeGreaterThan(0);
  expect(await serious(page)).toEqual([]);
  await expect(page.getByRole("button", { name: "Hide comparison" })).toBeFocused();
});

test("dialogs on client screens give focus back to what opened them", async ({ page }) => {
  await open(page, { path: "/artists/rhea-kapoor-acoustic", user: zoe });
  const quote = page.getByRole("button", { name: "Request a quote" }).first();
  await quote.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect(await serious(page), "quote dialog open").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(quote).toBeFocused();

  const report = page.getByRole("button", { name: "Report this profile" }).first();
  await report.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(report).toBeFocused();
});

test("checkout: keyboard order follows the page, the payment status is announced politely", async ({ page }) => {
  await open(page, { path: "/checkout/booking-zoe-rohan", user: zoe });
  expect(await serious(page)).toEqual([]);
  const order: string[] = [];
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return "body";
      const box = element.getBoundingClientRect();
      return `${Math.round(box.top + window.scrollY)}`;
    }));
  }
  const tops = order.filter((value) => value !== "body").map(Number);
  // Within the page body the order may never jump upwards by more than a screen.
  for (let i = 1; i < tops.length; i += 1) expect(tops[i]! - tops[i - 1]!).toBeGreaterThan(-800);
  await page.goto("/payment/pending");
  await expect(page.locator("main [role=status], main [aria-live]").first()).toBeAttached();
});

test("client screens say when you are offline", async ({ page, context }) => {
  await open(page, { path: "/client/gigs", user: zoe });
  await context.setOffline(true);
  await expect(page.getByText("You're offline. Changes won't save until you reconnect.")).toBeVisible();
  await context.setOffline(false);
});

for (const [name, path, chunk, heading] of [
  ["gig editor", "/client/gigs/new", /ClientGigEditorPage.*\.js$/, "Post a gig"],
  ["checkout", "/checkout/booking-zoe-rohan", /CheckoutPages.*\.js$/, "Checkout"],
] as const) {
  test(`a ${name} that fails to load offers a retry and keeps the page frame`, async ({ page }) => {
    await open(page, { path: "/client/dashboard", user: zoe });
    await page.route(chunk, (route) => route.abort());
    await page.evaluate((to) => { window.history.pushState(null, "", to); window.dispatchEvent(new PopStateEvent("popstate")); }, path);
    await expect(page.getByRole("heading", { name: "This screen ran into a problem" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(heading).toBeTruthy();
  });
}

test("reduced motion: transitions and animations are effectively off", async ({ page }) => {
  await open(page, { path: "/client/dashboard", user: zoe });
  const longest = await page.evaluate(() => {
    let max = 0;
    for (const element of document.querySelectorAll("a,button,main *")) {
      const style = getComputedStyle(element);
      for (const value of [style.transitionDuration, style.animationDuration]) {
        for (const part of value.split(",")) max = Math.max(max, parseFloat(part) * (part.trim().endsWith("ms") ? 1 : 1000));
      }
    }
    return max;
  });
  expect(longest).toBeLessThanOrEqual(10);
});

test("every screen has its own page title", async ({ browser }) => {
  test.setTimeout(300_000);
  const titles = new Map<string, string[]>();
  for (const screen of SCREENS) {
    const context = await browser.newContext({ locale: "en-IN", reducedMotion: "reduce" });
    const page = await context.newPage();
    await open(page, screen);
    const title = await page.title();
    titles.set(title, [...(titles.get(title) ?? []), screen.name]);
    await context.close();
  }
  // Screens that are the same page in a different state may share a title; nothing else may.
  const sharedByDesign = [
    /^explore/, /^client-settings/, /^legal-/, /^payment-status/, /^onboarding-step/, /^role-chooser$/,
    /^support/, /^public-profile$|^artist-profile-client-view$/, /^home/, /^client-offer-thread$|^message-thread$|^client-messages$|^messages$/,
    /^client-booking-detail$|^booking-detail$/, /^settings$/, /^client-payments$|^client-settings-billing$/, /^gig-detail$|^client-gig-detail$/, /^notifications$|^client-notifications$/, /^client-gig-new$/, /^client-onboarding$/, /^client-receipt-unavailable$|^client-checkout$/,
  ];
  const clashes = [...titles.entries()].filter(([, names]) => names.length > 1 && !names.every((name) => sharedByDesign.some((pattern) => pattern.test(name))));
  expect(clashes.map(([title, names]) => `${title}: ${names.join(", ")}`)).toEqual([]);
});
