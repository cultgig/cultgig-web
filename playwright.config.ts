import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

/** Browser checks run against a production build of demo mode: deterministic data, no services. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [["list"], ["html", { open: "never" }]],
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  expect: { toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.01 } },
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    // These win over any .env file, so a developer's own services are never touched.
    env: {
      VITE_APP_MODE: "demo",
      VITE_POSTHOG_KEY: "",
      VITE_API_BASE_URL: "",
      VITE_CLERK_PUBLISHABLE_KEY: "",
      VITE_CLOUDINARY_CLOUD_NAME: "",
      VITE_PAYMENTS_ENABLED: "false",
      POSTHOG_API_KEY: "",
      POSTHOG_PROJECT_ID: "",
    },
  },
});
