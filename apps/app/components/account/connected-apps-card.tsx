import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@repo/ui";
import { Plug } from "lucide-react";
import { useRef, useState } from "react";

import type { User } from "#lib/auth";
import { formatDate } from "#lib/format-date";
import {
  getOrganizationLabel,
  type Organization,
} from "#lib/organization-names";
import {
  useDisconnectMcpConnection,
  useMcpConnectionsQuery,
} from "#lib/queries/mcp";
import { useOrganizationsQuery } from "#lib/queries/organization";

import { CardFrame, ErrorAlert, LiveStatus } from "./card-parts";

/**
 * What the user has approved on the consent page, not who is online. Hidden while
 * there is nothing, but not when it fails to load, because this is where the user
 * ends access. Approvals outlast MCP being turned off, so it does not ask whether
 * MCP is on.
 */
export function ConnectedAppsCard({ user }: { user: User }) {
  const { t, i18n } = useLingui();
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The last success, with the connections there were at the time. */
  const [ended, setEnded] = useState<{
    text: MessageDescriptor;
    ids: string[];
  }>();
  const { data: connections, error } = useMcpConnectionsQuery(user.id);
  const { data: organizations = [] } = useOrganizationsQuery(user.id);
  const disconnect = useDisconnectMcpConnection(user.id);

  // Stays once the user has disconnected one: the last row going must not take the
  // heading that gets the focus and the status that says so
  if (!connections?.length && !error && disconnect.isIdle) return null;

  // Also those that are not connected, to tell equal names apart. That list can be
  // out of date, so the connected ones count by their own names too.
  const namesakes = [
    ...organizations,
    ...(connections ?? []).map(toOrganization),
  ];
  // A new connection can be to the same app and workspace, which the message would
  // then deny
  const announcement =
    ended && connections?.every(({ id }) => ended.ids.includes(id))
      ? t(ended.text)
      : "";

  return (
    <CardFrame
      icon={Plug}
      title={t`Connected apps`}
      headingRef={headingRef}
      description={t`Apps you’ve given access to a workspace.`}
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Could not load connected apps.</Trans>
        </p>
      )}
      {connections?.length ? (
        <ul role="list" className="divide-y">
          {connections.map((connection) => {
            const clientName = connection.clientName || t`Unnamed app`;
            const organizationLabel = getOrganizationLabel(
              toOrganization(connection),
              namesakes,
            );
            // An element, because `<Trans>` would read `<b>a</b>` in a string as a tag
            const workspace = <>{organizationLabel}</>;
            const connectedAt = formatDate(i18n, connection.connectedAt);
            const isDisconnecting =
              disconnect.isPending && disconnect.variables === connection.id;
            return (
              <li
                key={connection.id}
                className="flex items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium wrap-anywhere">
                    {clientName}
                  </p>
                  <p className="text-xs wrap-anywhere text-muted-foreground">
                    <Trans>
                      {workspace}, connected{" "}
                      <span className="whitespace-nowrap">{connectedAt}</span>
                    </Trans>
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="-mr-3 px-3 text-destructive hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-label={
                    isDisconnecting
                      ? t`Disconnect ${clientName} from ${organizationLabel} (disconnecting)`
                      : t`Disconnect ${clientName} from ${organizationLabel}`
                  }
                  aria-disabled={disconnect.isPending} // Keeps the focus, unlike `disabled`
                  onClick={({ currentTarget }) => {
                    if (disconnect.isPending) return;
                    setEnded(undefined);
                    disconnect.mutate(connection.id, {
                      onSuccess: () => {
                        setEnded({
                          text: connection.clientName
                            ? msg`Disconnected ${clientName} from ${organizationLabel}`
                            : msg`Disconnected Unnamed app from ${organizationLabel}`,
                          ids: connections.map(({ id }) => id),
                        });
                        // As for passkeys: the button goes with its row
                        if (
                          document.activeElement === currentTarget ||
                          document.activeElement === document.body
                        ) {
                          headingRef.current?.focus();
                        }
                      },
                    });
                  }}
                >
                  <Trans>Disconnect</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {disconnect.error && <ErrorAlert error={disconnect.error} />}
      <LiveStatus>{announcement}</LiveStatus>
    </CardFrame>
  );
}

const toOrganization = (connection: {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
}): Organization => ({
  id: connection.organizationId,
  name: connection.organizationName,
  slug: connection.organizationSlug,
});
