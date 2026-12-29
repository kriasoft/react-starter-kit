import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import {
  waitForInvitationPath,
  waitForOtpCode,
  waitForUnsubscribePath,
} from "./dev-log";

// The tests leave their rows in the database, so every run needs new names.
// Long enough not to repeat: a reused address would sign in to an existing account.
const runId = randomUUID().slice(0, 12);
const ownerEmail = `owner-${runId}@example.com`;
const recipientEmail = `recipient-${runId}@example.com`;
// Not "guest": in this app a guest is an anonymous session, which this is not.
const pendingEmail = `pending-${runId}@example.com`;
const acmeName = `Acme ${runId}`;
const betaName = `Beta ${runId}`;

const organizationSwitcher = (page: Page, organization = "") =>
  page.getByRole("button", {
    name: `Switch organization, current: ${organization}`,
  });

async function switchOrganization(page: Page, organization: string) {
  await organizationSwitcher(page).click();
  await page.getByRole("menuitemradio", { name: organization }).click();
  await expect(organizationSwitcher(page, organization)).toBeVisible();
}

/** From the Members page. Returns once the page has refetched its lists. */
async function invite(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText(`${email} is invited.`)).toBeVisible();
}

/** From the signup page. */
async function signUp(page: Page, email: string) {
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  const code = await waitForOtpCode(email);
  // The API prints the code before the page has the response, so wait for the code
  // step. Then reload, as a phone does that discarded the tab.
  await expect(page.getByLabel("Verification code")).toBeVisible();
  await page.reload();
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Verify code" }).click();
}

/** `page.request` shares the page's cookies, so it is the page's own session. */
async function getSession(page: Page) {
  const response = await page.request.get("/api/auth/get-session");
  expect(response.ok()).toBe(true);
  const body: { user: { id: string } } = await response.json();
  return body;
}

/** The suggested URL. */
const slugOf = (name: string) => name.toLowerCase().replaceAll(" ", "-");

async function getOrganizationId(page: Page, name: string) {
  const response = await page.request.get("/api/auth/organization/list");
  expect(response.ok()).toBe(true);
  const organizations: { id: string; slug: string }[] = await response.json();
  return organizations.find(({ slug }) => slug === slugOf(name))!.id;
}

/**
 * Asks the API for one organization's pending invitations. The UI assertions show
 * what a tab displays; this shows which organization a write reached.
 */
async function pendingInvitationEmails(page: Page, organizationId: string) {
  const { user } = await getSession(page);
  const response = await page.request.get("/api/trpc/invitation.listPending", {
    params: { input: JSON.stringify({ organizationId }) },
    headers: { "X-User-Id": user.id },
  });
  expect(response.ok()).toBe(true);
  const body: { result: { data: { invitations: { email: string }[] } } } =
    await response.json();
  return body.result.data.invitations.map(({ email }) => email);
}

// In order, because each test goes on where the previous one stopped
test.describe.serial("main path", () => {
  let ownerContext: BrowserContext;
  let ownerPage: Page;
  let acmeId: string;
  let betaId: string;
  let recipientContext: BrowserContext;
  let recipientPage: Page;

  test.beforeAll(async ({ browser }) => {
    ownerContext = await browser.newContext();
    ownerPage = await ownerContext.newPage();
    recipientContext = await browser.newContext();
    recipientPage = await recipientContext.newPage();
  });

  test.afterAll(async () => {
    await ownerContext?.close();
    await recipientContext?.close();
  });

  test("a new user signs up and creates an organization", async () => {
    await ownerPage.goto("/signup");
    await signUp(ownerPage, ownerEmail);

    await ownerPage.getByLabel("Your name").fill("Test Owner");
    await ownerPage.getByLabel("Organization name").fill(acmeName);
    await ownerPage
      .getByRole("button", { name: "Continue", exact: true })
      .click();

    await expect(organizationSwitcher(ownerPage, acmeName)).toBeVisible();
    await expect(ownerPage).toHaveURL(`/${slugOf(acmeName)}`);
    acmeId = await getOrganizationId(ownerPage, acmeName);
  });

  test("a recipient signs up and joins the organization", async () => {
    const page = recipientPage;
    await ownerPage.goto(`/${slugOf(acmeName)}/settings/members`);
    await invite(ownerPage, recipientEmail);

    await page.goto(await waitForInvitationPath(recipientEmail));
    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/signup/);
    await signUp(page, recipientEmail);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(organizationSwitcher(page, acmeName)).toBeVisible();

    await ownerPage.reload();
    await expect(
      ownerPage.getByText("2 members", { exact: true }),
    ).toBeVisible();
    const recipientRow = ownerPage
      .getByRole("listitem")
      .filter({ hasText: recipientEmail });
    await expect(recipientRow.getByText(/^member$/i)).toBeVisible();
  });

  test("two tabs work in two organizations", async () => {
    await organizationSwitcher(ownerPage).click();
    await ownerPage
      .getByRole("menuitem", { name: "Create organization" })
      .click();
    const dialog = ownerPage.getByRole("dialog");
    await dialog.getByLabel("Organization name").fill(betaName);
    await dialog.getByRole("button", { name: "Create organization" }).click();
    await expect(organizationSwitcher(ownerPage, betaName)).toBeVisible();
    await expect(ownerPage).toHaveURL(`/${slugOf(betaName)}`);
    betaId = await getOrganizationId(ownerPage, betaName);
    await switchOrganization(ownerPage, acmeName);
    await ownerPage.goto(`/${slugOf(acmeName)}/settings/members`);

    const otherTab = await ownerContext.newPage();
    await otherTab.goto(`/${slugOf(acmeName)}/settings/members`);
    await switchOrganization(otherTab, betaName);
    await expect(otherTab).toHaveURL(`/${slugOf(betaName)}/settings/members`);

    // A new tab opens the one used last in any
    const newTab = await ownerContext.newPage();
    await newTab.goto("/");
    await expect(newTab).toHaveURL(`/${slugOf(betaName)}`);
    await newTab.close();

    // This tab stays in Acme, also after it was reloaded, and acts on what it shows
    await ownerPage.reload();
    await expect(organizationSwitcher(ownerPage, acmeName)).toBeVisible();
    expect(await pendingInvitationEmails(ownerPage, acmeId)).not.toContain(
      pendingEmail,
    );
    await invite(ownerPage, pendingEmail);
    expect(await pendingInvitationEmails(ownerPage, acmeId)).toContain(
      pendingEmail,
    );
    expect(await pendingInvitationEmails(ownerPage, betaId)).not.toContain(
      pendingEmail,
    );
    await expect(
      ownerPage.getByText("2 members", { exact: true }),
    ).toBeVisible();
    await expect(
      ownerPage.getByRole("listitem").filter({ hasText: pendingEmail }),
    ).toBeVisible();

    await otherTab.reload();
    await expect(organizationSwitcher(otherTab, betaName)).toBeVisible();
    await expect(otherTab.getByText("1 member", { exact: true })).toBeVisible();
    await expect(otherTab.getByLabel("Email address")).toBeVisible();
    await expect(otherTab.getByText(pendingEmail)).toBeHidden();

    // Neither do they share the organization of pages whose URL names none
    for (const [tab, name] of [
      [ownerPage, acmeName],
      [otherTab, betaName],
    ] as const) {
      await tab.goto("/settings/account");
      await expect(organizationSwitcher(tab, name)).toBeVisible();
      await tab.goto("/");
      await expect(tab).toHaveURL(`/${slugOf(name)}`);
    }

    await otherTab.goBack();
    await expect(otherTab.getByRole("heading", { level: 1 })).toHaveText(
      "Account",
    );
  });

  test("a member finds an invitation to another organization without the email", async () => {
    const page = recipientPage;
    await ownerPage.goto(`/${slugOf(betaName)}/settings/members`);
    await invite(ownerPage, recipientEmail);

    await page.reload();
    await page
      .getByRole("button", { name: `${acmeName}, 1 invitation` })
      .press("Enter");
    await page.getByRole("menuitem", { name: betaName }).press("Enter");
    await expect(
      page.getByRole("heading", { name: `Join ${betaName}` }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Decline" }).click();
    await page.getByRole("link", { name: "Continue" }).click();
    await expect(
      page.getByRole("button", {
        name: `Switch organization, current: ${acmeName}`,
        exact: true,
      }),
    ).toBeVisible();
    expect(await pendingInvitationEmails(ownerPage, betaId)).not.toContain(
      recipientEmail,
    );
  });

  test("a recipient without an account stops invitation emails, and restores them", async ({
    page,
  }) => {
    const path = await waitForUnsubscribePath(pendingEmail);
    const unsubscribe = page.getByRole("button", { name: "Unsubscribe" });

    // Opening the link is not enough, because mail scanners do that too
    await page.goto(path);
    await expect(unsubscribe).toBeVisible();
    await page.reload();
    await unsubscribe.click();
    const off = page.getByRole("heading", {
      name: "Invitation emails are off",
    });
    await expect(off).toBeFocused();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();

    await page.goto(path);
    await expect(off).toBeVisible();
    await page
      .getByRole("button", { name: "Turn invitation emails back on" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Invitation emails are on" }),
    ).toBeFocused();
    await page.reload();
    await expect(unsubscribe).toBeVisible();
  });

  // Only a real browser refuses to focus what is inert, such as a closed sidebar.
  test("the sidebar works by keyboard, beside the page and as a drawer", async () => {
    const page = ownerPage;
    const press = (key: string) => page.keyboard.press(key);
    const openButton = page.getByRole("button", { name: "Open sidebar" });
    const closeButton = page.getByRole("button", { name: "Close sidebar" });
    const settingsLink = page.getByRole("link", { name: "Settings" });
    const accountMenu = page.getByRole("button", { name: /^Account menu/ });

    await page.goto("/");
    await closeButton.press("Enter");
    await expect(openButton).toBeFocused();
    await press("Enter");
    await expect(closeButton).toBeFocused();
    await expect(openButton).toBeHidden();
    await settingsLink.press("Enter");
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(page.getByRole("link", { name: "Account" })).toBeFocused();

    await page.goto(`/${slugOf(acmeName)}/settings/members`);
    await switchOrganization(page, betaName);
    await expect(page).toHaveURL(`/${slugOf(betaName)}/settings/members`);
    await expect(page.getByText(`access to ${betaName}`)).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    // Off screen rather than hidden, so that it can slide in
    const drawer = page.locator("#app-sidebar");
    await expect(drawer).not.toBeInViewport();
    await openButton.press("Enter");
    await expect(closeButton).toBeFocused();
    await expect(drawer).toBeInViewport({ ratio: 1 });
    // Escape closes one layer at a time
    await accountMenu.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await press("Escape");
    await expect(accountMenu).toBeFocused();
    await press("Escape");
    await expect(openButton).toBeFocused();
    await expect(drawer).not.toBeInViewport();

    // A pick closes the drawer, and the focus does not get lost in it
    await press("Enter");
    await organizationSwitcher(page, betaName).press("Enter");
    await page.getByRole("menuitemradio", { name: acmeName }).press("Enter");
    await expect(
      page.getByRole("banner").getByText(acmeName, { exact: true }),
    ).toBeVisible();
    await expect(openButton).toBeFocused();

    await press("Enter");
    await organizationSwitcher(page, acmeName).press("Enter");
    await page
      .getByRole("menuitem", { name: "Create organization" })
      .press("Enter");
    await expect(page.getByLabel("Organization name")).toBeFocused();
    await press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(openButton).toBeFocused();
  });

  test("the owner changes the name and URL of an organization, then deletes both", async () => {
    const page = ownerPage;
    const newName = `Renamed ${runId}`;
    const newSlug = `renamed-${runId}`;
    const deleteOrganization = async (name: string, slug: string) => {
      await page.goto(`/${slug}/settings/general`);
      await page.getByRole("button", { name: "Delete organization" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox").fill(name);
      await dialog.getByRole("button", { name: "Delete organization" }).click();
    };
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/${slugOf(acmeName)}/settings/general`);
    await page.getByLabel("Organization name").fill(newName);
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(organizationSwitcher(page, newName)).toBeVisible();

    await page.getByLabel("Organization URL").fill(slugOf(betaName));
    await page.getByRole("button", { name: "Save URL" }).click();
    await expect(page.getByText(/is already taken/)).toBeVisible();
    await page.getByLabel("Organization URL").fill(newSlug);
    await page.getByRole("button", { name: "Save URL" }).click();
    await expect(page).toHaveURL(`/${newSlug}/settings/general`);
    await page.goto(`/${slugOf(acmeName)}`);
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();

    await deleteOrganization(newName, newSlug);
    await expect(organizationSwitcher(page, betaName)).toBeVisible();
    await expect(page).toHaveURL(`/${slugOf(betaName)}`);

    await deleteOrganization(betaName, slugOf(betaName));
    await expect(page.getByText("Set up your organization")).toBeVisible();
  });

  test("the owner deletes the account, and the organization only they are in", async () => {
    const page = ownerPage;
    const soloName = `Solo ${runId}`;
    await page.getByLabel("Organization name").fill(soloName);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(organizationSwitcher(page, soloName)).toBeVisible();

    await page.goto("/settings/account");
    await page.getByRole("button", { name: "Delete account" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("listitem")).toHaveText([soloName]);
    await dialog.getByRole("textbox").fill(ownerEmail);
    await dialog.getByRole("button", { name: "Delete account" }).click();
    await expect(page).toHaveURL("/login?deleted=true");
    await expect(
      page.getByText("Your account has been deleted."),
    ).toBeVisible();

    await page.goto(`/${slugOf(soloName)}`);
    await expect(page).toHaveURL(/\/login\?returnTo=/);
  });
});
