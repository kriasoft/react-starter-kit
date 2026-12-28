/** @file What the billing page says and offers in each state of a subscription. */

import { act, screen, within } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import {
  acme,
  failure,
  offerOf,
  type Organization,
  renderApp,
  requestsTo,
  returnToTab,
  server,
  settle,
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
  const app = await renderApp("/acme/settings/billing");
  await screen.findByText("Subscription");
  return app;
}

it.each([
  [
    "active",
    { periodEnd: date },
    "Active",
    50,
    `Renews on ${format(date)}`,
    ["Switch to Starter", "Manage billing"],
  ],
  [
    "trialing",
    { trialEnd: date, periodEnd: date },
    "Trial",
    50,
    `Trial ends on ${format(date)}, then the paid subscription starts`,
    ["Switch to Starter", "Manage billing"],
  ],
  [
    "past_due",
    { periodEnd: date },
    "Payment failed",
    50,
    "The last payment did not go through. Settle it in the billing portal to keep the Pro plan.",
    ["Manage billing"],
  ],
  [
    "unpaid",
    { periodEnd: date },
    "Unpaid",
    2,
    "The subscription is unpaid, so the limits of the Free plan apply. Settle the payment in the billing portal to get the Pro plan back.",
    ["Manage billing"],
  ],
  [
    "paused",
    { periodEnd: date },
    "Paused",
    2,
    "The subscription is paused, so the limits of the Free plan apply. Check it in the billing portal.",
    ["Manage billing"],
  ],
] as const)(
  "explains a subscription that is %s, and offers what it allows",
  async (status, dates, label, members, text, actions) => {
    await openBilling({ plan: "pro", subscription: { status, ...dates } });
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(`Pro plan ${label}`);
    expect(main).toHaveTextContent(text);
    expect(screen.getByText(`Current limit: ${members} members`)).toBeVisible();
    expect(buttons()).toEqual(actions);
  },
);

it.each([
  [
    "starter",
    "month",
    "Monthly billing",
    [offerOf("pro", { intervals: ["month", "year"] })],
    ["Switch to Pro monthly", "Switch to Pro annual"],
    { plan: "pro", annual: true },
  ],
  [
    "pro",
    "month",
    "Monthly billing",
    [offerOf("starter"), offerOf("pro", { intervals: ["year"] })],
    ["Switch to Starter", "Switch to annual billing"],
    { plan: "pro", annual: true },
  ],
  [
    "pro",
    "year",
    "Annual billing",
    [offerOf("starter"), offerOf("pro")],
    ["Switch to Starter", "Switch to monthly billing"],
    { plan: "pro", annual: false },
  ],
] as const)(
  "asks for another plan or interval than %s by the %s",
  async (plan, interval, label, offers, labels, body) => {
    const { user } = await openBilling({
      plan,
      subscription: { interval },
      offers: [...offers],
    });
    // The first is the current one, the other names the row to switch to
    expect(
      screen.getAllByText(/^(Monthly|Annual) billing$/)[0],
    ).toHaveTextContent(label);
    expect(buttons()).toEqual([...labels, "Manage billing"]);
    const answer = Promise.withResolvers<Response>();
    server.override = (path) =>
      path === "/subscription/upgrade" ? answer.promise : undefined;
    const [, button] = labels;
    const opener = screen.getByRole("button", { name: button });
    await user.click(opener);
    expect(opener).toHaveTextContent("Opening portal...");
    expect(buttons()).toContain(labels[0]);

    answer.resolve(
      failure(400, "STRIPE_UPGRADE_FAILED", "Stripe could not open it"),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Stripe could not open it",
    );
    expect(buttons()).toEqual([...labels, "Manage billing"]);
    expect(requestsTo("/subscription/upgrade")).toMatchObject([
      { ...body, referenceId: acme.id },
    ]);
  },
);

it("shows only the error of the last button", async () => {
  const { user } = await openBilling({ plan: "starter" });
  server.override = (path) =>
    path.startsWith("/subscription/")
      ? failure(500, undefined, `Failed: ${path}`)
      : undefined;
  for (const [name, path] of [
    ["Switch to Pro", "/subscription/upgrade"],
    ["Manage billing", "/subscription/billing-portal"],
    ["Switch to Pro", "/subscription/upgrade"],
  ]) {
    await user.click(screen.getByRole("button", { name }));
    await screen.findByText(`Failed: ${path}`);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  }
});

it("offers annual billing at checkout if it has a price", async () => {
  const { user } = await openBilling({
    plan: undefined,
    offers: [
      offerOf("starter"),
      offerOf("pro", { intervals: ["month", "year"] }),
    ],
  });
  expect(buttons()).toEqual([
    "Upgrade to Starter",
    "Upgrade to Pro monthly",
    "Upgrade to Pro annual",
  ]);
  server.override = (path) =>
    path === "/subscription/upgrade"
      ? failure(500, undefined, "No Stripe")
      : undefined;
  await user.click(screen.getByRole("button", { name: /annual/ }));
  await screen.findByText("No Stripe");
  expect(requestsTo("/subscription/upgrade")).toMatchObject([
    { plan: "pro", annual: true },
  ]);
});

it.each([true, false])(
  "says before a switch what happens to a team that is too large: %s",
  async (wouldExceedMemberLimit) => {
    await openBilling({
      plan: "pro",
      offers: [offerOf("starter", { wouldExceedMemberLimit })],
    });
    const text = /Everyone stays, but nobody can join until there is room/;
    expect(screen.queryAllByText(text)).toHaveLength(
      wouldExceedMemberLimit ? 1 : 0,
    );
  },
);

it.each([
  ["trialing", true],
  ["active", false],
] as const)("while %s, warns about the trial: %s", async (status, warns) => {
  await openBilling({ plan: "pro", subscription: { status } });
  const text = /Switching can end the trial/;
  expect(screen.queryAllByText(text)).toHaveLength(warns ? 1 : 0);
});

it.each([
  ["owner", "Check it", ["Manage billing"]],
  ["member", "An owner or admin can check it", []],
])(
  "offers no switch while a change is scheduled, as %s",
  async (role, text, actions) => {
    await openBilling({
      role,
      plan: "pro",
      subscription: { periodEnd: date, isChangeScheduled: true },
    });
    expect(screen.queryByText(/^Renews on/)).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent(
      `A change to the subscription is scheduled. ${text} in the billing portal.`,
    );
    expect(buttons()).toEqual(actions);
  },
);

it("shows the current state when the payment failed before a switch", async () => {
  const { user } = await openBilling({ plan: "starter" });
  server.organizations = [
    { ...acme, plan: "starter", subscription: { status: "past_due" } },
  ];
  server.override = (path) =>
    path === "/subscription/upgrade"
      ? failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed")
      : undefined;
  screen.getByRole("button", { name: "Switch to Pro" }).focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Already subscribed",
  );
  await screen.findByText("Payment failed");
  expect(buttons()).toEqual(["Manage billing"]);
  expect(screen.getByRole("heading", { name: "Subscription" })).toHaveFocus();
});

// Neither renews nor becomes paid once it ends by then
it.each([
  ["active", { periodEnd: date, cancelAt: date }],
  ["active", { periodEnd: date, cancelAt: earlier }],
  ["trialing", { trialEnd: date, periodEnd: date, cancelAt: date }],
  ["trialing", { trialEnd: date, periodEnd: date, cancelAt: earlier }],
] as const)(
  "announces only the end of a subscription that is %s with %o",
  async (status, dates) => {
    await openBilling({ plan: "pro", subscription: { status, ...dates } });
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(`Ends on ${format(dates.cancelAt)}`);
    expect(main).not.toHaveTextContent("Renews");
    expect(main).not.toHaveTextContent("the paid subscription starts");
    expect(buttons()).toEqual(["Manage billing"]);
  },
);

// Whatever date is stored: each needs a payment or a decision first
it.each(["trialing", "past_due", "unpaid", "paused"] as const)(
  "promises no renewal while %s",
  async (status) => {
    await openBilling({
      plan: "pro",
      subscription: { status, periodEnd: date },
    });
    expect(screen.getByRole("main")).not.toHaveTextContent("Renews");
  },
);

it.each([
  ["past_due", "Ask an owner or admin to settle it"],
  [
    "unpaid",
    "Ask an owner or admin to settle the payment in the billing portal",
  ],
  ["paused", "Ask an owner or admin to check it in the billing portal"],
] as const)(
  "sends a member to an owner or admin while %s",
  async (status, text) => {
    await openBilling({
      role: "member",
      plan: "pro",
      subscription: { status },
    });
    expect(screen.getByRole("main")).toHaveTextContent(text);
    expect(buttons()).toEqual([]);
  },
);

it("shows what each plan includes before the user picks one", async () => {
  await openBilling({ plan: undefined });
  const [starter, pro] = within(
    screen.getByRole("list", { name: "Available plans" }),
  ).getAllByRole("listitem");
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
  upgrade.focus();
  await user.keyboard("{Enter}");
  expect(upgrade).toHaveTextContent("Opening checkout...");
  for (const button of upgrades) {
    expect(button).toHaveAttribute("aria-disabled", "true");
    // In a browser `disabled` drops the focus, but not in Happy DOM
    expect(button).toBeEnabled();
  }
  expect(upgrade).toHaveFocus();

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

it("opens one checkout, whatever is clicked while it opens", async () => {
  const { user } = await openBilling({ plan: undefined });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/upgrade" ? answer.promise : undefined;
  const upgrades = await screen.findAllByRole("button", { name: /^Upgrade/ });
  for (const button of [...upgrades, ...upgrades]) await user.click(button);

  answer.resolve(failure(500, undefined, "No Stripe"));
  await screen.findByText("No Stripe");
  expect(requestsTo("/subscription/upgrade")).toMatchObject([
    { plan: "starter" },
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

it.each(["past_due", "unpaid", "paused"] as const)(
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
] as const)(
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
  upgrade.focus();
  await user.keyboard("{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Already subscribed",
  );
  await screen.findByText("Active");
  expect(buttons()).toEqual(["Switch to Starter", "Manage billing"]);
  expect(screen.getByRole("heading", { name: "Subscription" })).toHaveFocus();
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
  const upgrade = await screen.findByRole("button", { name: "Upgrade to Pro" });
  upgrade.focus();
  await user.keyboard("{Enter}");
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  expect(buttons()).toEqual(["Manage billing"]);
  expect(screen.getByRole("heading", { name: "Subscription" })).toHaveFocus();
  expect(screen.queryByText("No active subscription")).not.toBeInTheDocument();

  await user.click(manage);
  await screen.findByText("Stripe is down");
  expect(screen.getByText("Already subscribed")).toBeVisible();
  expect(buttons()).toEqual(["Manage billing"]);
  expect(requestsTo("/subscription/billing-portal")).toMatchObject([
    { referenceId: acme.id, customerType: "organization" },
  ]);
});

it("keeps the focus on the card when it moved to the other plan before the refusal", async () => {
  const { user } = await openBilling({ plan: undefined });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/upgrade" ? answer.promise : undefined;
  const starter = await screen.findByRole("button", {
    name: "Upgrade to Starter",
  });
  starter.focus();
  await user.keyboard("{Enter}");
  await user.tab();
  expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toHaveFocus();

  answer.resolve(failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed"));
  await screen.findByRole("button", { name: "Manage billing" });
  expect(screen.getByRole("heading", { name: "Subscription" })).toHaveFocus();
});

it("leaves a focus that moved on before the refusal", async () => {
  const { user } = await openBilling({ plan: undefined });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/upgrade" ? answer.promise : undefined;
  await user.click(
    await screen.findByRole("button", { name: "Upgrade to Pro" }),
  );
  const link = screen.getByRole("link", { name: "Members" });
  link.focus();

  answer.resolve(failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed"));
  await screen.findByRole("button", { name: "Manage billing" });
  expect(link).toHaveFocus();
});

it("says so when Stripe cannot be reached", async () => {
  const { user } = await openBilling({ plan: "pro" });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/billing-portal" ? answer.promise : undefined;
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  manage.focus();
  await user.keyboard("{Enter}");
  expect(manage).toHaveTextContent("Opening portal...");
  expect(manage).toHaveAttribute("aria-disabled", "true");
  expect(manage).toBeEnabled(); // `disabled` would drop the focus in a browser
  expect(manage).toHaveFocus();

  // What the API answers to an unexpected error
  answer.resolve(
    Response.json({ error: "Internal Server Error" }, { status: 500 }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not open Stripe. Try again.",
  );
  expect(manage).toHaveFocus();
});

it("opens the portal once, however often it is clicked", async () => {
  const { user } = await openBilling({ plan: "pro" });
  const answer = Promise.withResolvers<Response>();
  server.override = (path) =>
    path === "/subscription/billing-portal" ? answer.promise : undefined;
  const manage = await screen.findByRole("button", { name: "Manage billing" });
  await user.click(manage);
  await user.click(manage);

  answer.resolve(failure(500, undefined, "No Stripe"));
  await screen.findByText("No Stripe");
  expect(requestsTo("/subscription/billing-portal")).toHaveLength(1);
});

it("shows a switch whose webhook arrives after the page has loaded, and stops asking", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => void vi.useRealTimers());
  await openBilling({ plan: "starter" });
  server.organizations = [{ ...acme, plan: "pro" }];
  const poll = async () => {
    await act(() => vi.advanceTimersByTimeAsync(3000));
    await settle();
  };
  await poll();
  expect(screen.getByText("Pro plan")).toBeVisible();
  expect(buttons()).toEqual(["Switch to Starter", "Manage billing"]);

  for (let i = 0; i < 10; i++) await poll();
  server.organizations = [{ ...acme, plan: "starter" }];
  await poll();
  expect(screen.getByText("Pro plan")).toBeVisible();
});

it("shows a payment that failed since, when the user returns to the tab", async () => {
  await openBilling({ plan: "pro", subscription: { periodEnd: date } });
  server.organizations = [
    { ...acme, plan: "pro", subscription: { status: "past_due" } },
  ];
  returnToTab();
  await screen.findByText("Payment failed");
});
