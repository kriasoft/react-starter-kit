import { I18nProvider } from "@lingui/react";
import { act, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { MouseEventHandler, ReactNode } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { i18n } from "#lib/i18n";

import { Layout } from ".";

// The sidebar alone is under test. `app-shell.test.tsx` has the whole app.
vi.mock(
  import("#components/workspace"),
  () =>
    ({
      WorkspaceSwitcherProvider: ({ children }: { children: ReactNode }) =>
        children,
      CreateWorkspaceDialog: () => null,
      WorkspaceSwitcher: () => null,
      CurrentWorkspace: () => null,
      useWorkspaceSwitcher: () => ({
        current: { slug: "acme" },
        receivedInvitations: [],
      }),
    }) as never,
);
vi.mock(
  import("#lib/queries/session"),
  () => ({ useSignOut: () => ({}) }) as never,
);
vi.mock(import("./account-menu"), () => ({ AccountMenu: () => null }) as never);
vi.mock(
  import("@tanstack/react-router"),
  () =>
    ({
      useMatches: () => undefined, // No settings page
      useRouter: () => ({ subscribe: () => () => {} }),
      Link: ({
        children,
        onClick,
      }: {
        children: ReactNode;
        onClick: MouseEventHandler;
      }) => <button onClick={onClick}>{children}</button>,
    }) as never,
);

const initialWidth = window.innerWidth;

function resizeTo(width: number) {
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event("resize"));
  });
}

beforeEach(() => {
  resizeTo(1280);
  onTestFinished(() => resizeTo(initialWidth));
});

const renderLayout = () =>
  render(
    <I18nProvider i18n={i18n}>
      <Layout>Page</Layout>
    </I18nProvider>,
  );

const getOpenButton = () =>
  screen.getByRole("button", { name: "Open sidebar" });
const getCloseButton = () =>
  screen.getByRole("button", { name: "Close sidebar" });
const getSidebar = () => screen.getByRole("complementary");
const expectSidebarOpen = (isOpen: boolean) =>
  expect(getSidebar().closest("[inert]") === null).toBe(isOpen);

it("starts closed below `md`, where it is a drawer, and open from there on", () => {
  resizeTo(767);
  const { unmount } = renderLayout();
  expect(getOpenButton()).toBeVisible();
  expectSidebarOpen(false);
  unmount();

  resizeTo(768);
  renderLayout();
  expectSidebarOpen(true);
});

it("has no header while the sidebar is beside the page", async () => {
  const user = userEvent.setup();
  renderLayout();
  expect(screen.queryByRole("banner")).not.toBeInTheDocument();

  // Each button takes the focus from the other, by keyboard as well
  getCloseButton().focus();
  await user.keyboard("{Enter}");
  expect(getOpenButton()).toHaveFocus();
  expectSidebarOpen(false);
  await user.keyboard("{Enter}");
  expect(getCloseButton()).toHaveFocus();
  expectSidebarOpen(true);
  expect(screen.queryByRole("banner")).not.toBeInTheDocument();
});

it("closes the sidebar when the window becomes narrow, but does not reopen it", () => {
  renderLayout();
  resizeTo(1281); // Happy DOM reports a change only from its second resize on
  screen.getByRole("button", { name: "Dashboard" }).focus();

  resizeTo(390);
  expect(getOpenButton()).toHaveFocus();
  resizeTo(1280);
  expect(getOpenButton()).toBeVisible();
});

it("closes the sidebar when a link is clicked, on a narrow window only", async () => {
  const user = userEvent.setup();
  renderLayout();
  await user.click(screen.getByRole("button", { name: "Dashboard" }));
  expectSidebarOpen(true);

  resizeTo(1281);
  resizeTo(390);
  await user.click(getOpenButton());
  await user.click(screen.getByRole("button", { name: "Dashboard" }));
  expect(getOpenButton()).toHaveFocus();
});

it.each(["Meta", "Control"])(
  "keeps the sidebar open when %s opens the link in a new tab",
  async (key) => {
    const user = userEvent.setup();
    renderLayout();
    resizeTo(1281);
    resizeTo(390);
    await user.click(getOpenButton());
    await user.keyboard(`{${key}>}`);
    await user.click(screen.getByRole("button", { name: "Dashboard" }));
    expectSidebarOpen(true);
  },
);

async function renderWithOpenDrawer() {
  const user = userEvent.setup();
  renderLayout();
  resizeTo(1281);
  resizeTo(390);
  await user.click(getOpenButton());
  return user;
}

function expectPageInert(isInert: boolean) {
  for (const element of [
    screen.getByRole("banner"),
    screen.getByText("Page"),
  ]) {
    expect(element.closest("[inert]") !== null).toBe(isInert);
  }
}

it("takes the page and its header out of reach while the drawer covers them", async () => {
  await renderWithOpenDrawer();
  expect(getCloseButton()).toHaveFocus();
  expect(getCloseButton().closest("[inert]")).toBeNull();
  expectPageInert(true);
});

it.each([
  {
    way: "Escape",
    close: (user: UserEvent) => user.keyboard("{Escape}"),
  },
  {
    way: "its close button",
    close: (user: UserEvent) => user.click(getCloseButton()),
  },
  {
    way: "a click on the backdrop",
    close: (user: UserEvent) =>
      user.click(document.querySelector('div[aria-hidden="true"]')!),
  },
])("closes the drawer with $way", async ({ close }) => {
  const user = await renderWithOpenDrawer();
  // Browsers do not focus an inert element, but Happy DOM does
  const toggle = getOpenButton();
  const recordInertOnFocus = vi.fn();
  toggle.addEventListener("focus", () =>
    recordInertOnFocus(toggle.closest("[inert]") !== null),
  );

  await close(user);
  expect(getOpenButton()).toHaveFocus();
  expect(recordInertOnFocus.mock.calls).toEqual([[false]]);
  expectPageInert(false);
});

it("gives the page back when the window becomes wide", async () => {
  await renderWithOpenDrawer();
  resizeTo(1280);
  expectSidebarOpen(true);
  expect(screen.getByText("Page").closest("[inert]")).toBeNull();
});

it("leaves Escape to whatever has already handled it", async () => {
  const user = await renderWithOpenDrawer();
  getCloseButton().addEventListener("keydown", (event) =>
    event.preventDefault(),
  );
  await user.keyboard("{Escape}");
  expectSidebarOpen(true);
});
