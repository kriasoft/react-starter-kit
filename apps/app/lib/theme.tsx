import { useLayoutEffect, useSyncExternalStore } from "react";

/** The names are those of shadcn/ui and next-themes, so copied code fits. */
export type ResolvedTheme = "light" | "dark";
export type Theme = ResolvedTheme | "system";

/**
 * Shared with the inline bootstrap script in `index.html`, which applies the
 * theme before first paint. Keep the key and its JSON encoding in sync.
 */
const STORAGE_KEY = "theme";

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/**
 * Held in memory rather than read back from storage on each render, so that a
 * choice still applies when the browser refuses to save it.
 */
let currentTheme: Theme = "system";

const listeners = new Set<() => void>();

/** Anything can end up in `localStorage`. */
function parseTheme(json: string | null): Theme {
  try {
    const value: unknown = JSON.parse(json ?? "null");
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

function loadTheme() {
  try {
    currentTheme = parseTheme(localStorage.getItem(STORAGE_KEY));
  } catch {
    // The browser denies storage. Keep what this tab already shows.
  }
  listeners.forEach((listener) => listener());
}

function setTheme(theme: Theme) {
  currentTheme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // Persistence is best-effort; the choice still applies this session.
  }
  listeners.forEach((listener) => listener());
}

loadTheme();

// Fires for changes made in other tabs, with no key when storage is cleared.
// Reads the value again, because the event can be older than a choice made here.
window.addEventListener("storage", ({ key }) => {
  if (key === STORAGE_KEY || key === null) loadTheme();
});

function subscribeToTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribeToSystemTheme(listener: () => void) {
  const media = window.matchMedia(COLOR_SCHEME_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/**
 * Read during render – starting from a guess would repaint the document a frame
 * after the bootstrap script already got it right.
 */
function getSystemTheme(): ResolvedTheme {
  return window.matchMedia(COLOR_SCHEME_QUERY).matches ? "dark" : "light";
}

/**
 * Keeps `<html>` in sync with the resolved theme: the `dark` class drives
 * Tailwind's dark variant, `color-scheme` drives native UI (scrollbars, form
 * controls), and `theme-color` drives mobile browser chrome.
 *
 * Mount near the root. The bootstrap script in `index.html` settles all three
 * before first paint; this keeps them current afterwards, and catches an OS or
 * cross-tab change that landed between that script and React starting.
 */
export function ThemeSync() {
  const { resolvedTheme } = useTheme();

  useLayoutEffect(() => {
    const root = document.documentElement;
    // Buttons and links would fade to their new colors after the rest of the
    // page. `globals.css` stops that until the class is gone.
    root.classList.add("theme-switching");
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.style.colorScheme = resolvedTheme;

    // Derived from CSS rather than repeated here. `index.html` and
    // `site.manifest` do have to repeat it – they load before any stylesheet –
    // so `--theme-color` in `globals.css` is the value they must track.
    const color = getComputedStyle(root)
      .getPropertyValue("--theme-color")
      .trim();

    if (color) {
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", color);
    }

    // Reading a style above has applied the new colors, so none can fade now.
    root.classList.remove("theme-switching");
  }, [resolvedTheme]);

  return null;
}

export function useTheme(): {
  /** What the user picked. */
  theme: Theme;
  /** What is showing: `theme`, with "system" resolved to the OS setting. */
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
} {
  const theme = useSyncExternalStore(subscribeToTheme, () => currentTheme);
  const systemTheme = useSyncExternalStore(
    subscribeToSystemTheme,
    getSystemTheme,
  );
  const resolvedTheme = theme === "system" ? systemTheme : theme;
  return { theme, resolvedTheme, setTheme };
}
