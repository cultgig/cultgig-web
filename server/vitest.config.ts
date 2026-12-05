import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"],
    globalSetup: ["src/tests/globalSetup.ts"],
    setupFiles: ["src/tests/workerPorts.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/tests/**", "src/scripts/**", "src/index.ts"],
      reporter: ["text-summary"],
      // A floor just under today's figures, so coverage can't quietly slide.
      thresholds: { statements: 80, branches: 67, functions: 82, lines: 84 },
    },
  },
});
