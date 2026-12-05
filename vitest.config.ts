import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    css: false,
    // The business rules are the part that must stay covered; screens are tested by behaviour.
    coverage: {
      include: ["src/domain/**/*.ts"],
      reporter: ["text-summary"],
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
    // A developer's .env must not switch the tests to the real Clerk or API.
    env: { VITE_APP_MODE: "", VITE_CLERK_PUBLISHABLE_KEY: "", VITE_API_BASE_URL: "", VITE_POSTHOG_KEY: "" },
  },
});
