import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Node, not jsdom: these are pure-function and API-client contract tests.
    // Dashboard components need the Next.js runtime and live API, so they are
    // verified through typecheck and build rather than rendered here.
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
