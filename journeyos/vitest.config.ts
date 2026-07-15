import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    // Integration tests share one Postgres database and TRUNCATE between
    // tests — they must not run in parallel files/threads.
    fileParallelism: false,
    pool: "forks",
  },
});
