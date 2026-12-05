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
    // A developer's .env must not switch the tests to the real Clerk or API.
    env: { VITE_APP_MODE: "", VITE_CLERK_PUBLISHABLE_KEY: "", VITE_API_BASE_URL: "", VITE_POSTHOG_KEY: "" },
  },
});
