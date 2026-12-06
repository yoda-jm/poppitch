import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "tools/*/test/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
      "apps/server/test/**/*.test.ts",
    ],
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
