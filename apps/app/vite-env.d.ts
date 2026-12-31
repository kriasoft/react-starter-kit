// No imports: they would make this a module, and the interface would no longer
// merge with Vite's global one.
interface ImportMetaEnv {
  readonly VITE_APP_NAME: string;
}

// Compiled by `@lingui/vite-plugin`
declare module "*.po" {
  export const messages: import("@lingui/core").Messages;
}
