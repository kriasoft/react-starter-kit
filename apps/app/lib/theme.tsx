import { useLayoutEffect, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";

/**
 * Shared with the inline bootstrap script in `index.html`, which applies the
 * theme before first paint. Keep the key and its JSON encoding in sync.
 */
const STORAGE_KEY = "theme";

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/** Anything can end up in `localStorage`, so both read paths come through here. */
function parsePreference(json: string | null): ThemePreference {
  try {
    const value: unknown = JSON.parse(json ?? "null");
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/**
 * Runs while this module evaluates, so a browser that denies storage access
 * would otherwise take down the bundle before anything renders.
 */
function readPreference(): ThemePreference {
  try {
    return parsePreference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return "system";
  }
}

/**
 * Held in memory rather than read back from storage on each render, so that a
 * choice still applies when the browser refuses to save it.
 */
let currentPreference = readPreference();

const listeners = new Set<() => void>();

function updatePreference(preference: ThemePreference) {
  currentPreference = preference;
  listeners.forEach((listener) => listener());
}

function setPreference(preference: ThemePreference) {
  updatePreference(preference);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // Persistence is best-effort; the choice still applies this session.
  }
}

// Fires only for changes made in other tabs. Attached here, not on subscribe,
// so that no change is missed between the read above and the first mount.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY && event.storageArea === localStorage) {
    updatePreference(parsePreference(event.newValue));
  }
});

function subscribeToPreference(listener: () => void) {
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
function getSystemTheme(): Theme {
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
  const { theme } = useTheme();

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = theme;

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
  }, [theme]);

  return null;
}

export function useTheme(): {
  theme: Theme;
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
} {
  const preference = useSyncExternalStore(
    subscribeToPreference,
    () => currentPreference,
  );
  const systemTheme = useSyncExternalStore(
    subscribeToSystemTheme,
    getSystemTheme,
  );
  const theme = preference === "system" ? systemTheme : preference;
  return { theme, preference, setPreference };
}
