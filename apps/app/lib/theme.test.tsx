import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import indexHtml from "../index.html?raw";

const root = document.documentElement;

const mediaListeners = new Set<(event: MediaQueryListEvent) => void>();
let systemPrefersDark = false;

function setSystemPrefersDark(matches: boolean) {
  systemPrefersDark = matches;
  act(() => {
    mediaListeners.forEach((listener) =>
      listener({ matches } as MediaQueryListEvent),
    );
  });
}

/** A fresh module per render, because it reads storage while it loads. */
async function renderTheme() {
  vi.resetModules();
  const { ThemeSync, useTheme } = await import("./theme");

  function ThemeProbe() {
    const { theme, preference, setPreference } = useTheme();

    return (
      <>
        <span data-testid="theme">{theme}</span>
        <span data-testid="preference">{preference}</span>
        <button type="button" onClick={() => setPreference("dark")}>
          dark
        </button>
        <button type="button" onClick={() => setPreference("system")}>
          system
        </button>
      </>
    );
  }

  return render(
    <>
      <ThemeSync />
      <ThemeProbe />
    </>,
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function fireStorageEvent(init: StorageEventInit) {
  fireEvent(
    window,
    new StorageEvent("storage", {
      key: "theme",
      storageArea: localStorage,
      ...init,
    }),
  );
}

function syncFromOtherTab(value: string) {
  fireStorageEvent({ newValue: JSON.stringify(value) });
}

describe("theme", () => {
  beforeEach(() => {
    mediaListeners.clear();
    systemPrefersDark = false;
    // `vi.restoreAllMocks` can't undo a spy on Happy DOM's Storage, so each
    // test gets a fresh one.
    vi.stubGlobal("localStorage", new window.Storage());
    root.classList.remove("dark");
    root.style.colorScheme = "";

    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return systemPrefersDark;
        },
        addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
          mediaListeners.add(cb);
        },
        removeEventListener: (
          _: string,
          cb: (e: MediaQueryListEvent) => void,
        ) => {
          mediaListeners.delete(cb);
        },
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("follows the OS setting by default", async () => {
    systemPrefersDark = true;
    await renderTheme();

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    // The default is never written back.
    expect(localStorage.getItem("theme")).toBeNull();
  });

  it("does not undo what the bootstrap script already applied", async () => {
    // A system-dark user, with the class already on <html> as index.html leaves
    // it. Resolving the OS setting a frame late here would repaint to light.
    systemPrefersDark = true;
    root.classList.add("dark");

    const applied: (boolean | undefined)[] = [];
    const toggle = root.classList.toggle.bind(root.classList);
    vi.spyOn(root.classList, "toggle").mockImplementation((token, force) => {
      applied.push(force);
      return toggle(token, force);
    });

    await renderTheme();

    expect(applied).toEqual([true]);
  });

  it("restores a persisted preference over the OS setting", async () => {
    localStorage.setItem("theme", JSON.stringify("dark"));
    await renderTheme();

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.style.colorScheme).toBe("dark");
  });

  it.each([
    ["unrecognized", JSON.stringify("sepia")],
    ["malformed", "dark"],
  ])("ignores an %s persisted value", async (_, stored) => {
    localStorage.setItem("theme", stored);
    await renderTheme();

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
  });

  it("persists the preference and updates the document", async () => {
    await renderTheme();

    click("dark");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("theme")).toBe(JSON.stringify("dark"));

    click("system");
    expect(screen.getByTestId("theme")).toHaveTextContent("light");
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.style.colorScheme).toBe("light");
  });

  it("tracks OS changes while following the system", async () => {
    await renderTheme();
    expect(screen.getByTestId("theme")).toHaveTextContent("light");

    setSystemPrefersDark(true);

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
  });

  it("ignores OS changes once a preference is set", async () => {
    await renderTheme();

    click("dark");
    setSystemPrefersDark(false);

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });

  it("returns to the current OS setting, not the one it started with", async () => {
    localStorage.setItem("theme", JSON.stringify("light"));
    await renderTheme();

    setSystemPrefersDark(true);
    expect(screen.getByTestId("theme")).toHaveTextContent("light");

    click("system");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });

  it("syncs across tabs via storage events", async () => {
    await renderTheme();

    syncFromOtherTab("dark");

    expect(screen.getByTestId("preference")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
  });

  it.each([
    ["unrecognized", JSON.stringify("sepia")],
    ["malformed", "light"],
    ["removed", null],
  ])(
    "falls back to the OS for an %s value from another tab",
    async (_, newValue) => {
      await renderTheme();

      // Sync to dark first, so falling back to "system" can't pass by doing nothing.
      syncFromOtherTab("dark");
      fireStorageEvent({ newValue });

      expect(screen.getByTestId("preference")).toHaveTextContent("system");
      expect(screen.getByTestId("theme")).toHaveTextContent("light");
    },
  );

  it("ignores storage events for anything else", async () => {
    await renderTheme();

    const newValue = JSON.stringify("dark");
    fireStorageEvent({ key: "other", newValue });
    fireStorageEvent({ storageArea: sessionStorage, newValue });

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
  });

  it("still applies the theme when persistence fails", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await renderTheme();

    click("dark");

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
  });

  it("survives storage that throws on read", async () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    await renderTheme();

    expect(screen.getByTestId("preference")).toHaveTextContent("system");
  });

  it("survives a browser that denies storage access", async () => {
    // Blocked cookies make the property itself throw. `beforeEach` stubbed it,
    // so `vi.unstubAllGlobals` restores the original.
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    await renderTheme();
    expect(screen.getByTestId("preference")).toHaveTextContent("system");

    click("dark");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(root.classList.contains("dark")).toBe(true);
  });

  it("shares its storage contract with the pre-paint bootstrap", () => {
    // A mismatch only shows as a white flash for dark-mode users, so nothing
    // else catches it. The tests above pin theme.tsx to the same key and
    // encoding, holding the two files in step.
    expect(indexHtml).toContain('localStorage.getItem("theme")');
    expect(indexHtml).toContain("JSON.parse");
    expect(indexHtml).toContain("(prefers-color-scheme: dark)");
  });
});
