import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { NotFoundPage } from "./components/not-found";
import { i18n } from "./lib/i18n";
import { queryClient } from "./lib/query";
import { routeTree } from "./lib/routeTree.gen";
import { ThemeSync } from "./lib/theme";

import "./styles/globals.css";

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  // The app shell scrolls its `<main>`, which stays mounted between pages
  scrollRestoration: true,
  scrollToTopSelectors: ["main"],
  defaultNotFoundComponent: NotFoundPage,
  // The 404 page brings its own `<main>`, so it must not render inside a layout
  notFoundMode: "root",
});

const container = document.getElementById("root");
const root = createRoot(container!);

root.render(
  <StrictMode>
    <ThemeSync />
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        {/* Router and Query devtools share one shell in the root route. */}
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>
  </StrictMode>,
);

if (import.meta.hot) {
  import.meta.hot.dispose(() => root.unmount());
}

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
