import { act, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { MouseEventHandler, ReactNode } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { Layout } from ".";

// The sidebar alone is under test
vi.mock(
  import("#components/organization"),
  () =>
    ({
      OrganizationSwitcherProvider: ({ children }: { children: ReactNode }) =>
        children,
      CreateOrganizationDialog: () => null,
      OrganizationSwitcher: () => null,
      OrganizationSwitchAlert: () => null,
    }) as never,
);
vi.mock(import("#components/user-menu"), () => ({ UserMenu: () => null }));
vi.mock(
  import("@tanstack/react-router"),
  () =>
    ({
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

// The sidebar has a close button of its own
const getToggle = (name: "Open sidebar" | "Close sidebar") =>
  within(screen.getByRole("banner")).getByRole("button", { name });
const getCloseButton = () =>
  within(screen.getByRole("complementary")).getByRole("button", {
    name: "Close sidebar",
  });

it("starts closed on a narrow screen", () => {
  resizeTo(390);
  render(<Layout>Page</Layout>);
  expect(getToggle("Open sidebar")).toBeVisible();
});

it("closes the sidebar when the window becomes narrow, but does not reopen it", () => {
  render(<Layout>Page</Layout>);
  resizeTo(1281); // Happy DOM reports a change only from its second resize on
  screen.getByRole("button", { name: "Members" }).focus();

  resizeTo(390);
  expect(getToggle("Open sidebar")).toHaveFocus();
  resizeTo(1280);
  expect(getToggle("Open sidebar")).toBeVisible();
});

it("closes the sidebar when a link is clicked, on a narrow window only", async () => {
  const user = userEvent.setup();
  render(<Layout>Page</Layout>);
  await user.click(screen.getByRole("button", { name: "Members" }));
  expect(getToggle("Close sidebar")).toBeVisible();

  resizeTo(1281);
  resizeTo(390);
  await user.click(getToggle("Open sidebar"));
  await user.click(screen.getByRole("button", { name: "Members" }));
  expect(getToggle("Open sidebar")).toHaveFocus();
});

it.each(["Meta", "Control"])(
  "keeps the sidebar open when %s opens the link in a new tab",
  async (key) => {
    const user = userEvent.setup();
    render(<Layout>Page</Layout>);
    resizeTo(1281);
    resizeTo(390);
    await user.click(getToggle("Open sidebar"));
    await user.keyboard(`{${key}>}`);
    await user.click(screen.getByRole("button", { name: "Members" }));
    expect(getToggle("Close sidebar")).toBeVisible();
  },
);

async function renderWithOpenDrawer() {
  const user = userEvent.setup();
  render(<Layout>Page</Layout>);
  resizeTo(1281);
  resizeTo(390);
  await user.click(getToggle("Open sidebar"));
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
  const toggle = getToggle("Close sidebar");
  const recordInertOnFocus = vi.fn();
  toggle.addEventListener("focus", () =>
    recordInertOnFocus(toggle.closest("[inert]") !== null),
  );

  await close(user);
  expect(getToggle("Open sidebar")).toHaveFocus();
  expect(recordInertOnFocus.mock.calls).toEqual([[false]]);
  expectPageInert(false);
});

it("gives the page back when the window becomes wide", async () => {
  await renderWithOpenDrawer();
  resizeTo(1280);
  expect(getToggle("Close sidebar")).toBeVisible();
  expectPageInert(false);
});

it("leaves Escape to whatever has already handled it", async () => {
  const user = await renderWithOpenDrawer();
  getCloseButton().addEventListener("keydown", (event) =>
    event.preventDefault(),
  );
  await user.keyboard("{Escape}");
  expect(getToggle("Close sidebar")).toBeVisible();
});
