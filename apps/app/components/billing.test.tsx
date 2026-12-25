/** @file What the billing page says and offers in each state of a subscription. */

import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  acme,
  failure,
  type Organization,
  renderApp,
  requestsTo,
  returnToTab,
  server,
} from "#components/test-app";

const earlier = "2026-02-20T12:00:00.000Z";
const date = "2026-03-05T12:00:00.000Z";
const later = "2026-04-09T12:00:00.000Z";
const format = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

const buttons = () =>
  within(screen.getByRole("main"))
    .queryAllByRole("button")
    .map((button) => button.textContent);

async function openBilling(organization: Partial<Organization>) {
  server.organizations = [{ ...acme, ...organization }];
  const app = await renderApp("/settings/billing");
  await screen.findByText("Subscription");
  return app;
}

it.each([
  ["active", { periodEnd: date }, "Active", `Renews on ${format(date)}`],
  [
    "active",
    { periodEnd: date, cancelAt: date },
    "Active",
    `Ends on ${format(date)}`,
  ],
  [
    "active",
    { periodEnd: date, cancelAt: earlier },
    "Active",
    `Ends on ${format(earlier)}`,
  ],
  [
    "trialing",
    { trialEnd: date, periodEnd: date },
    "Trial",
    `Trial ends on ${format(date)}, then the paid subscription starts`,
  ],
  [
    "trialing",
    { trialEnd: date, periodEnd: date, cancelAt: date },
    "Trial",
    `Ends on ${format(date)}`,
  ],
  [
    "trialing",
    { trialEnd: date, periodEnd: date, cancelAt: earlier },
    "Trial",
    `Ends on ${format(earlier)}`,
  ],
  [
    "past_due",
    { periodEnd: date },
    "Payment failed",
    "The last payment did not go through. Settle it in the billing portal to keep the Pro plan.",
  ],
  [
    "unpaid",
    { periodEnd: date },
    "Unpaid",
    "The subscription is unpaid, so the limits of the Free plan apply. Settle the payment in the billing portal to get the Pro plan back.",
  ],
  [
    "paused",
    { periodEnd: date },
    "Paused",
    "The subscription is paused, so the limits of the Free plan apply. Check it in the billing portal.",
  ],
])(
  "explains a subscription that is %s with %o, and offers only the portal",
  async (status, dates, label, text) => {
    await openBilling({ plan: "pro", subscription: { status, ...dates } });
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(`Pro plan (${label})`);
    expect(main).toHaveTextContent(text);
    expect(main).toHaveTextContent(
      ["unpaid", "paused"].includes(status)
        ? /Current limit: 1 member(?!s)/
        : "Current limit: 50 members",
    );
    // Only one that goes on is said to renew or to become paid
    if (!text.startsWith("Renews")) {
      expect(main).not.toHaveTextContent("Renews");
    }
    if (!text.startsWith("Trial ends")) {
      expect(main).not.toHaveTextContent("the paid subscription starts");
    }
    expect(buttons()).toEqual(["Manage billing"]);
  },
);

it.each([
  ["past_due", "Ask an owner or admin to settle it"],
  [
    "unpaid",
    "Ask an owner or admin to settle the payment in the billing portal",
  ],
  ["paused", "Ask an owner or admin to check it in the billing portal"],
])("sends a member to an owner or admin while %s", async (status, text) => {
  await openBilling({ role: "member", plan: "pro", subscription: { status } });
  expect(screen.getByRole("main")).toHaveTextContent(text);
  expect(buttons()).toEqual([]);
});

it("shows what each plan includes before the user picks one", async () => {
  await openBilling({ plan: undefined });
  const [starter, pro] = within(screen.getByRole("main")).getAllByRole(
    "listitem",
  );
  expect(starter).toHaveTextContent("Up to 5 members");
  expect(starter).not.toHaveTextContent("Free for");
  expect(pro).toHaveTextContent("Up to 50 members");
  expect(pro).toHaveTextContent("Free for 14 days, then paid");
  expect(buttons()).toEqual(["Upgrade to Starter", "Upgrade to Pro"]);
});

it.each(["Starter", "Pro"])("checks out the %s plan", async (plan) => {
  // An admin, who may buy it as well as an owner
  const { user } = await openBilling({ role: "admin", plan: undefined });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/upgrade" ? answer.promise : undefined;
  const upgrades = await screen.findAllByRole("button", { name: /^Upgrade/ });
  const upgrade = screen.getByRole("button", { name: `Upgrade to ${plan}` });
  await user.click(upgrade);
  expect(upgrade).toHaveTextContent("Opening checkout...");
  // Ignored while the first one is pending
  for (const button of upgrades) {
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
  }
  upgrade.focus();

  answer.resolve(failure(500, undefined, "No Stripe"));
  await screen.findByText("No Stripe");
  for (const button of upgrades) {
    expect(button).toHaveAttribute("aria-disabled", "false");
  }
  expect(upgrade).toHaveFocus();
  expect(upgrade).toHaveTextContent(`Upgrade to ${plan}`);
  expect(requestsTo("/subscription/upgrade")).toMatchObject([
    {
      plan: plan.toLowerCase(),
      referenceId: acme.id,
      customerType: "organization",
    },
  ]);
});

it("promises no trial to an organization that had one", async () => {
  await openBilling({ plan: undefined, hasUsedTrial: true });
  await screen.findByRole("button", { name: "Upgrade to Pro" });
  expect(screen.getByRole("main")).not.toHaveTextContent("Free for");
});

it("offers a member no plans", async () => {
  await openBilling({ role: "member", plan: undefined });
  await screen.findByText("No active subscription");
  expect(buttons()).toEqual([]);
});

it.each(["past_due", "unpaid", "paused"])(
  "says when a subscription that is %s ends",
  async (status) => {
    await openBilling({
      plan: "pro",
      subscription: { status, cancelAt: date },
    });
    expect(screen.getByRole("main")).toHaveTextContent(
      `Ends on ${format(date)}`,
    );
  },
);

it.each([
  [
    "trialing",
    { trialEnd: date },
    `Trial ends on ${format(date)}, then the paid subscription starts`,
  ],
  ["active", { periodEnd: date }, `Renews on ${format(date)}`],
])(
  "announces the payment before a later end while %s",
  async (status, dates, text) => {
    await openBilling({
      plan: "pro",
      subscription: { status, ...dates, cancelAt: later },
    });
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(text);
    expect(main).toHaveTextContent(`Ends on ${format(later)}`);
  },
);

// The second is the plugin's own, for an active subscription with the same plan
it.each([
  [409, "SUBSCRIPTION_EXISTS"],
  [400, "ALREADY_SUBSCRIBED_PLAN"],
])("replaces stale offers when the API answers %i %s", async (status, code) => {
  const { user } = await openBilling({ plan: undefined });
  const upgrade = await screen.findByRole("button", {
    name: "Upgrade to Pro",
  });
  // Another admin subscribed meanwhile
  server.organizations = [{ ...acme, plan: "pro" }];
  server.override = (path) =>
    path === "/subscription/upgrade"
      ? failure(status, code, "Already subscribed")
      : undefined;
  await user.click(upgrade);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Already subscribed",
  );
  await screen.findByText("(Active)");
  expect(buttons()).toEqual(["Manage billing"]);
});

it("leaves only the portal while just Stripe knows the subscription", async () => {
  const { user } = await openBilling({ plan: undefined });
  server.override = (path) => {
    if (path === "/subscription/upgrade") {
      return failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed");
    }
    if (path === "/subscription/billing-portal") {
      return failure(500, undefined, "Stripe is down");
    }
  };
  await user.click(
    await screen.findByRole("button", { name: "Upgrade to Pro" }),
  );
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  expect(buttons()).toEqual(["Manage billing"]);
  expect(screen.queryByText("No active subscription")).not.toBeInTheDocument();

  await user.click(manage);
  await screen.findByText("Stripe is down");
  expect(screen.getByText("Already subscribed")).toBeVisible();
  expect(buttons()).toEqual(["Manage billing"]);
  expect(requestsTo("/subscription/billing-portal")).toMatchObject([
    { referenceId: acme.id, customerType: "organization" },
  ]);
});

it("says so when Stripe cannot be reached", async () => {
  const { user } = await openBilling({ plan: "pro" });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/billing-portal" ? answer.promise : undefined;
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  await user.click(manage);
  expect(manage).toHaveTextContent("Opening portal...");
  expect(manage).toHaveAttribute("aria-disabled", "true");
  await user.click(manage); // Ignored while the first one is pending

  // What the API answers to an unexpected error
  answer.resolve(
    Response.json({ error: "Internal Server Error" }, { status: 500 }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not open Stripe. Try again.",
  );
  expect(manage).toHaveFocus();
  expect(requestsTo("/subscription/billing-portal")).toHaveLength(1);
});

it("shows a payment that failed since, when the user returns to the tab", async () => {
  await openBilling({ plan: "pro", subscription: { periodEnd: date } });
  server.organizations = [
    { ...acme, plan: "pro", subscription: { status: "past_due" } },
  ];
  returnToTab();
  await screen.findByText("(Payment failed)");
});
