/** @file What the billing page says and offers in each state of a subscription. */

import { screen, waitFor, within } from "@testing-library/react";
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
    { periodEnd: date, cancelAt: later },
    "Active",
    `Ends on ${format(later)}`,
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
    "past_due",
    { periodEnd: date },
    "Payment failed",
    "The last payment did not go through. Update the payment method in the billing portal to keep the Pro plan.",
  ],
  [
    "unpaid",
    { periodEnd: date },
    "Unpaid",
    "The subscription is unpaid, so the limits of the Free plan apply. Pay in the billing portal to get the Pro plan back.",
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
    expect(main).toHaveTextContent(`Pro plan(${label})`);
    expect(main).toHaveTextContent(text);
    // Only an active one that goes on renews
    if (!text.startsWith("Renews")) {
      expect(main).not.toHaveTextContent("Renews");
    }
    expect(buttons()).toEqual(["Manage Billing"]);
  },
);

it.each([
  ["past_due", "Ask an owner or admin to update the payment method"],
  ["unpaid", "Ask an owner or admin to pay in the billing portal"],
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

it("promises no trial to an organization that had one", async () => {
  await openBilling({ plan: undefined, hasUsedTrial: true });
  await screen.findByRole("button", { name: "Upgrade to Pro" });
  expect(screen.getByRole("main")).not.toHaveTextContent("Free for");
});

it("offers a member no plans", async () => {
  await openBilling({ role: "member", plan: undefined });
  await screen.findByText("No subscription");
  expect(buttons()).toEqual([]);
});

it("replaces stale offers when the API refuses a second subscription", async () => {
  const { user } = await openBilling({ plan: undefined });
  const upgrade = await screen.findByRole("button", {
    name: "Upgrade to Pro",
  });
  // Another admin subscribed meanwhile, and the payment failed
  server.organizations = [
    { ...acme, plan: "pro", subscription: { status: "past_due" } },
  ];
  server.override = (path) =>
    path === "/subscription/upgrade"
      ? failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed")
      : undefined;
  await user.click(upgrade);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Already subscribed",
  );
  await waitFor(() => expect(buttons()).toEqual(["Manage Billing"]));
  expect(screen.getByRole("main")).toHaveTextContent("(Payment failed)");
  expect(requestsTo("/subscription/upgrade")).toHaveLength(1);
});

it("opens the portal for a subscription that only Stripe knows", async () => {
  const { user } = await openBilling({ plan: undefined });
  server.override = (path) =>
    path === "/subscription/upgrade"
      ? failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed")
      : undefined;
  await user.click(
    await screen.findByRole("button", { name: "Upgrade to Pro" }),
  );
  await screen.findByRole("button", { name: "Manage Billing" });
});

it("shows a payment that failed since, when the user returns to the tab", async () => {
  await openBilling({ plan: "pro", subscription: { periodEnd: date } });
  server.organizations = [
    { ...acme, plan: "pro", subscription: { status: "past_due" } },
  ];
  returnToTab();
  await screen.findByText("(Payment failed)");
});
