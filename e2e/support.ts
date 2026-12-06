import { expect, type Page } from "@playwright/test";

/** Everything in the demo seed is dated from this instant, so pages render the same every run. */
export const NOW = new Date("2026-11-23T10:00:00+05:30");

export type DemoUser = "demo-artist-rhea" | "demo-artist-rohan" | "demo-artist-meera" | "demo-client-zoe";

export interface Screen {
  name: string;
  path: string;
  user?: DemoUser;
}

const rhea = "demo-artist-rhea" as const;
const rohan = "demo-artist-rohan" as const;

export const SCREENS: Screen[] = [
  { name: "sign-in", path: "/sign-in" },
  { name: "sign-up", path: "/sign-up" },
  { name: "role-chooser", path: "/onboarding", user: rhea },
  ...[2, 3, 4, 5, 6, 7, 8].map((step) => ({ name: `onboarding-step-${step}`, path: `/onboarding/artist?edit=1&step=${step}`, user: rhea })),
  { name: "support-signed-in", path: "/support", user: "demo-client-zoe" },
  { name: "client-settings", path: "/settings", user: "demo-client-zoe" },
  { name: "client-settings-privacy", path: "/settings?tab=privacy", user: "demo-client-zoe" },
  { name: "client-settings-discovery", path: "/settings?tab=discovery", user: "demo-client-zoe" },
  { name: "client-settings-profile", path: "/client/settings/profile", user: "demo-client-zoe" },
  { name: "client-settings-billing", path: "/client/settings/billing", user: "demo-client-zoe" },
  { name: "client-inbox", path: "/client/applications", user: "demo-client-zoe" },
  { name: "client-offer-thread", path: "/messages/conv-zoe-rhea", user: "demo-client-zoe" },
  { name: "safety", path: "/safety" },
  { name: "client-payments", path: "/client/payments", user: "demo-client-zoe" },
  { name: "client-receipt-unavailable", path: "/client/payments/booking-zoe-rohan/receipt", user: "demo-client-zoe" },
  { name: "client-checkout", path: "/checkout/booking-zoe-rohan", user: "demo-client-zoe" },
  { name: "client-saved-artists", path: "/client/saved", user: "demo-client-zoe" },
  { name: "artist-profile-client-view", path: "/artists/rhea-kapoor-acoustic", user: "demo-client-zoe" },
  { name: "client-onboarding", path: "/onboarding/client?edit=1", user: "demo-client-zoe" },
  { name: "dashboard", path: "/artist/dashboard", user: rhea },
  { name: "profile", path: "/artist/profile", user: rhea },
  { name: "profile-edit", path: "/artist/profile/edit", user: rhea },
  { name: "portfolio", path: "/artist/portfolio", user: rhea },
  { name: "services", path: "/artist/services", user: rhea },
  { name: "availability", path: "/artist/availability", user: rhea },
  { name: "gigs", path: "/artist/gigs", user: rhea },
  { name: "gig-detail", path: "/artist/gigs/gig-terrace-acoustic", user: rhea },
  { name: "applications", path: "/artist/applications", user: rhea },
  { name: "proposals", path: "/artist/proposals", user: rhea },
  { name: "bookings", path: "/artist/bookings", user: rohan },
  { name: "booking-detail", path: "/bookings/booking-zoe-rohan", user: rohan },
  { name: "reviews", path: "/artist/reviews", user: rohan },
  { name: "earnings", path: "/artist/earnings", user: rohan },
  { name: "payouts", path: "/artist/earnings/payouts", user: rohan },
  { name: "messages", path: "/messages", user: rhea },
  { name: "message-thread", path: "/messages/conv-zoe-rhea", user: rhea },
  { name: "notifications", path: "/notifications", user: rhea },
  { name: "settings", path: "/settings", user: rhea },
  { name: "public-profile", path: "/artists/rhea-kapoor-acoustic" },
  { name: "explore", path: "/explore" },
  { name: "explore-filtered", path: "/explore?category=singers-and-vocalists&city=Mumbai&price=5k_15k&rating=4&sort=rating" },
  { name: "explore-signed-in", path: "/explore", user: "demo-client-zoe" },
  { name: "legal-terms", path: "/terms" },
  { name: "legal-privacy", path: "/privacy" },
  { name: "not-found", path: "/this-page-does-not-exist" },
];

/** Fixed clock, a signed-in demo user if asked, and the analytics question already answered. */
export async function open(page: Page, screen: Pick<Screen, "path" | "user">): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript((user) => {
    if (sessionStorage.getItem("e2e-seeded")) return;
    sessionStorage.setItem("e2e-seeded", "1");
    localStorage.setItem("cultgig.analytics-consent", "rejected");
    if (user) localStorage.setItem("cultgig.demo.session", JSON.stringify({ userId: user }));
  }, screen.user ?? null);
  await page.goto(screen.path);
  await settled(page);
}

export async function settled(page: Page): Promise<void> {
  await expect(page.locator("h1").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
}
