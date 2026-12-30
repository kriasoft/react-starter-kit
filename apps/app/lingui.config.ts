import { defineConfig } from "@lingui/cli";
import { formatter } from "@lingui/format-po";

/** Which messages are extracted, and into what. See docs/frontend/i18n.md. */
export default defineConfig({
  sourceLocale: "en",
  locales: ["en"],
  catalogs: [
    {
      path: "<rootDir>/locales/{locale}",
      include: ["<rootDir>/components", "<rootDir>/lib", "<rootDir>/routes"],
      exclude: ["**/*.test.*", "**/*.gen.ts"],
    },
  ],
  // Line numbers would put the catalogs out of date with every edit above a message
  format: formatter({ lineNumbers: false }),
});
