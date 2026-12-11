import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    coverage: {
      provider: "v8",
      include: [
        "src/**/*.ts",
        "scripts/azure/**/*.ts",
        "scripts/google/**/*.ts",
        "scripts/aws/**/*.ts",
        "scripts/drift.ts",
      ],
      exclude: ["**/*.test.ts", "src/types.ts"],
      // A ratchet, not a target: raise it as coverage rises, never lower it to pass.
      thresholds: { statements: 98, branches: 95, functions: 100, lines: 99 },
    },
  },
});
