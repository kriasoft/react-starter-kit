import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { waitForInvitationPath, waitForOtpCode } from "./dev-log";

// The tests leave their rows in the database, so every run needs new names.
const runId = randomUUID().slice(0, 8);
const ownerEmail = `owner-${runId}@example.com`;
const recipientEmail = `recipient-${runId}@example.com`;
// Not "guest": in this app a guest is an anonymous session, which this is not.
const pendingEmail = `pending-${runId}@example.com`;
const acme = `Acme ${runId}`;
const beta = `Beta ${runId}`;

const switcher = (page: Page, organization = "") =>
  page.getByRole("button", {
    name: `Switch organization, current: ${organization}`,
  });

async function switchOrganization(page: Page, organization: string) {
  await switcher(page).click();
  await page.getByRole("menuitemradio", { name: organization }).click();
  await expect(switcher(page, organization)).toBeVisible();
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
  await page.getByLabel("Verification code").fill(await waitForOtpCode(email));
  await page.getByRole("button", { name: "Verify code" }).click();
}

/** `page.request` shares the page's cookies, so it is the page's own session. */
async function session(page: Page) {
  const response = await page.request.get("/api/auth/get-session");
  expect(response.ok()).toBe(true);
  const body: {
    user: { id: string };
    session: { activeOrganizationId: string };
  } = await response.json();
  return body;
}

/**
 * The pending invitations of the organization the request names, whatever the
 * session's active one is. A stale tab must get its own organization's answer.
 */
async function pendingEmails(page: Page, organizationId: string) {
  const { user } = await session(page);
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

  test.beforeAll(async ({ browser }) => {
    ownerContext = await browser.newContext();
    ownerPage = await ownerContext.newPage();
  });

  test.afterAll(async () => {
    await ownerContext?.close();
  });

  test("a new user signs up and creates an organization", async () => {
    await ownerPage.goto("/signup");
    await signUp(ownerPage, ownerEmail);

    await ownerPage.getByLabel("Your name").fill("Test Owner");
    await ownerPage.getByLabel("Organization name").fill(acme);
    await ownerPage
      .getByRole("button", { name: "Continue", exact: true })
      .click();

    await expect(switcher(ownerPage, acme)).toBeVisible();
    acmeId = (await session(ownerPage)).session.activeOrganizationId;
  });

  test("an invited person signs up and joins", async ({ page }) => {
    await ownerPage.goto("/members");
    await invite(ownerPage, recipientEmail);

    await page.goto(await waitForInvitationPath(recipientEmail));
    await page.getByRole("link", { name: "Sign up" }).click();
    await signUp(page, recipientEmail);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(switcher(page, acme)).toBeVisible();

    await ownerPage.reload();
    await expect(
      ownerPage.getByText("2 members", { exact: true }),
    ).toBeVisible();
  });

  test("a tab writes to its own organization after another tab switches", async () => {
    await switcher(ownerPage).click();
    await ownerPage
      .getByRole("menuitem", { name: "Create organization" })
      .click();
    const dialog = ownerPage.getByRole("dialog");
    await dialog.getByLabel("Organization name").fill(beta);
    await dialog.getByRole("button", { name: "Create organization" }).click();
    await expect(switcher(ownerPage, beta)).toBeVisible();
    betaId = (await session(ownerPage)).session.activeOrganizationId;
    await switchOrganization(ownerPage, acme);

    const otherTab = await ownerContext.newPage();
    await otherTab.goto("/members");
    await switchOrganization(otherTab, beta);

    // The session now names Beta, but this page still shows Acme, and has to act
    // on what it shows. Requests that name Acme still get Acme's answer.
    await expect(switcher(ownerPage, acme)).toBeVisible();
    expect(await pendingEmails(ownerPage, acmeId)).not.toContain(pendingEmail);
    await invite(ownerPage, pendingEmail);
    expect(await pendingEmails(ownerPage, acmeId)).toContain(pendingEmail);
    expect(await pendingEmails(ownerPage, betaId)).not.toContain(pendingEmail);
    await expect(
      ownerPage.getByText("2 members", { exact: true }),
    ).toBeVisible();
    await expect(
      ownerPage.getByRole("listitem").filter({ hasText: pendingEmail }),
    ).toBeVisible();

    await otherTab.reload();
    await expect(switcher(otherTab, beta)).toBeVisible();
    await expect(otherTab.getByText("1 member", { exact: true })).toBeVisible();
    await expect(otherTab.getByLabel("Email address")).toBeVisible();
    await expect(otherTab.getByText(pendingEmail)).toBeHidden();
  });
});
