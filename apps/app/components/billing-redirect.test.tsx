/** @file When the billing page opens Stripe, and what it looks like until then and after. */

import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  acme,
  failure,
  northwind,
  pickOrganization,
  renderApp,
  requestsTo,
  server,
  settle,
  startOpeningMembers,
} from "#components/test-app";

it.each([
  {
    button: "Upgrade to Pro",
    plan: undefined,
    path: "/subscription/upgrade",
    urls: ["successUrl", "cancelUrl", "returnUrl"],
  },
  {
    button: "Switch to Pro",
    plan: "starter",
    path: "/subscription/upgrade",
    urls: ["returnUrl"],
  },
  {
    button: "Manage billing",
    plan: "starter",
    path: "/subscription/billing-portal",
    urls: ["returnUrl"],
  },
] as const)(
  "returns from Stripe to the billing page after $button",
  async ({ button, plan, path, urls }) => {
    // The test router keeps its history in memory
    const before = window.location.href;
    window.history.replaceState(null, "", "/acme/settings/billing");
    onTestFinished(() => window.history.replaceState(null, "", before));
    server.organizations = [northwind, { ...acme, plan }];
    const { user } = await renderApp("/acme/settings/billing");
    server.override = (requested) =>
      requested === path ? failure(500, undefined, "No Stripe") : undefined;
    await user.click(await screen.findByRole("button", { name: button }));
    await screen.findByText("No Stripe");

    const [body] = requestsTo(path);
    expect(body).toMatchObject({
      referenceId: acme.id,
      customerType: "organization",
    });
    for (const url of urls) {
      expect(body[url]).toBe(`${window.location.origin}/acme/settings/billing`);
    }
  },
);

const stripeUrl = "https://checkout.stripe.com/c/pay/cs_test_1";

/** Answers as the plugin does, once released, and catches the redirect. */
function holdStripe() {
  const setHref = vi
    .spyOn(window.location, "href", "set")
    .mockImplementation(() => {});
  onTestFinished(() => setHref.mockRestore());
  const answer = Promise.withResolvers<void>();
  server.override = async (path) => {
    if (!path.startsWith("/subscription/")) return undefined;
    const redirect = !requestsTo(path).at(-1)?.disableRedirect;
    await answer.promise;
    return Response.json({ url: stripeUrl, redirect });
  };
  return { setHref, release: answer.resolve };
}

describe.each([
  { button: "Upgrade to Pro", plan: undefined },
  { button: "Switch to Pro", plan: "starter" },
  { button: "Manage billing", plan: "starter" },
] as const)("$button", ({ button, plan }) => {
  it("opens Stripe once, and is locked until the browser leaves", async () => {
    server.organizations = [{ ...acme, plan }];
    const { user } = await renderApp("/acme/settings/billing");
    const { setHref, release } = holdStripe();
    const opener = await screen.findByRole("button", { name: button });
    await user.dblClick(opener);
    const expectBusy = () => {
      expect(opener).toHaveAttribute("aria-disabled", "true");
      expect(opener).toHaveTextContent(/^Opening (checkout|portal)\.\.\.$/);
      expect(opener).toHaveFocus();
    };
    expectBusy();
    release();
    await waitFor(() => expect(setHref).toHaveBeenCalled());
    await settle();
    expectBusy();
    await user.click(opener);
    await settle();
    expect(setHref.mock.calls).toEqual([[stripeUrl]]);

    // Back restores the page as it was
    const event = new Event("pageshow");
    Object.assign(event, { persisted: true });
    act(() => void window.dispatchEvent(event));
    await waitFor(() =>
      expect(opener).toHaveAttribute("aria-disabled", "false"),
    );
    expect(opener).toHaveTextContent(button);
  });

  it.each(["another organization", "another page"])(
    "does not open Stripe once the user is on %s",
    async (where) => {
      server.organizations = [northwind, { ...acme, plan }];
      const { user } = await renderApp("/acme/settings/billing");
      const { setHref, release } = holdStripe();
      await user.click(await screen.findByRole("button", { name: button }));
      if (where === "another page") {
        await user.click(screen.getByRole("link", { name: "Members" }));
        await screen.findByRole("heading", { name: "Members" });
      } else {
        await pickOrganization(user, "Acme Inc", "Northwind Labs");
        await screen.findByText("Only owners and admins can manage billing.");
      }
      release();
      await settle();
      expect(setHref).not.toHaveBeenCalled();
    },
  );

  it("does not open Stripe while the next page loads, nor stay busy if the user comes back", async () => {
    server.organizations = [{ ...acme, plan }];
    const { user, router } = await renderApp("/acme/settings/billing");
    const { setHref, release } = holdStripe();
    const opener = await screen.findByRole("button", { name: button });
    await user.click(opener);
    startOpeningMembers(router, acme);
    release();
    await waitFor(() =>
      expect(opener).toHaveAttribute("aria-disabled", "false"),
    );
    expect(setHref).not.toHaveBeenCalled();

    act(() => router.history.back());
    await settle();
    await user.click(opener);
    await waitFor(() => expect(setHref).toHaveBeenCalledWith(stripeUrl));
  });
});

// Billing does not know the subscription yet, so only the refusal hides the upgrades
it.each(["Back from Stripe", "Back from another page"])(
  "keeps a refusal, and the focus, after %s",
  async (way) => {
    server.organizations = [{ ...acme, plan: undefined }];
    const { user, router } = await renderApp("/acme/settings/billing");
    const { setHref, release } = holdStripe();
    const answerPortal = server.override!;
    server.override = (path) =>
      path === "/subscription/upgrade"
        ? failure(409, "SUBSCRIPTION_EXISTS", "Already subscribed")
        : answerPortal(path);
    await user.click(
      await screen.findByRole("button", { name: "Upgrade to Pro" }),
    );
    const manage = await screen.findByRole("button", {
      name: "Manage billing",
    });
    await user.click(manage);
    if (way === "Back from Stripe") {
      release();
      await waitFor(() => expect(setHref).toHaveBeenCalled());
      const event = new Event("pageshow");
      Object.assign(event, { persisted: true });
      act(() => void window.dispatchEvent(event));
    } else {
      startOpeningMembers(router, acme);
      release();
      await settle();
      act(() => router.history.back());
    }
    await waitFor(() =>
      expect(manage).toHaveAttribute("aria-disabled", "false"),
    );
    expect(manage).toHaveTextContent("Manage billing");
    expect(manage).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Upgrade/ })).toBeNull();
  },
);
