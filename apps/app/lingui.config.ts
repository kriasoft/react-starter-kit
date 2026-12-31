import { defineConfig } from "@lingui/cli";
import { formatter } from "@lingui/format-po";

/** Which messages are extracted, and into what. See docs/frontend/i18n.md. */
export default defineConfig({
  sourceLocale: "en",
  locales: ["en"],
  catalogs: [
    {
      path: "<rootDir>/locales/{locale}",
      // All of it: the check cannot miss a message in a file that is not listed
      include: ["<rootDir>"],
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.test.*",
        "**/*.gen.ts",
      ],
    },
  ],
  // Line numbers would put the catalogs out of date with every edit above a message
  format: formatter({ lineNumbers: false }),
});
