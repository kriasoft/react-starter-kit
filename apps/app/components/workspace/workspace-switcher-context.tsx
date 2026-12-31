import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useRef,
  useState,
} from "react";

import { focusFirstReachable } from "#lib/focus";
import { findLastOrganization } from "#lib/last-organization";
import {
  getOrganizationLabel,
  type Organization,
} from "#lib/organization-names";
import { useReceivedInvitationsQuery } from "#lib/queries/invitation";
import {
  type CreateOrganizationInput,
  useCreateOrganization,
  useOrganizationsQuery,
} from "#lib/queries/organization";
import { useSessionQuery } from "#lib/queries/session";

type SwitcherContextValue = ReturnType<typeof useSwitcherState>;

const SwitcherContext = createContext<SwitcherContextValue | null>(null);

/** The switcher, the create dialog, and the received invitations. */
export function useWorkspaceSwitcher(): SwitcherContextValue {
  const context = use(SwitcherContext);
  if (!context) throw new Error("WorkspaceSwitcherProvider is missing");
  return context;
}

interface ProviderProps {
  /** Takes the focus while the switcher is in a closed sidebar. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function WorkspaceSwitcherProvider(props: ProviderProps) {
  const { data: session } = useSessionQuery();
  const userId = session?.user.id;

  // Keyed, so that the next user does not get a draft of the previous one.
  return (
    <SwitcherStateProvider
      key={userId ?? "signed-out"}
      userId={userId}
      {...props}
    />
  );
}

function SwitcherStateProvider({
  userId,
  fallbackFocusRef,
  children,
}: ProviderProps & { userId: string | undefined }) {
  const { t } = useLingui();
  const switcher = useSwitcherState(userId, fallbackFocusRef);

  // What the page shows changes without a new heading, also on Back
  const { current, labelOf } = switcher;
  const { organizationSlug } = useParams({ strict: false });
  const [announcedId, setAnnouncedId] = useState(current?.id);
  // Kept with the name it had, or a rename would announce a switch
  const [announcement, setAnnouncement] = useState<MessageDescriptor>();
  // Only once it is open: the switcher also falls back to one the user has not opened
  if (
    current &&
    current.id !== announcedId &&
    (!announcedId || current.slug === organizationSlug)
  ) {
    setAnnouncedId(current.id);
    if (announcedId) {
      const organizationLabel = labelOf(current);
      setAnnouncement(msg`Switched to ${organizationLabel}`);
    }
  }

  return (
    <SwitcherContext value={switcher}>
      {children}
      {/* Here, not in the switcher, which a closed sidebar makes inert and so
          silent. Always mounted, or its first message is not announced.
          `aria-live` repeats what the role implies, because it is what keeps Radix
          from hiding the element while the create dialog closes. */}
      <output aria-live="polite" className="sr-only">
        {announcement && t(announcement)}
      </output>
    </SwitcherContext>
  );
}

function useSwitcherState(
  userId: string | undefined,
  fallbackFocusRef: RefObject<HTMLElement | null>,
) {
  const navigate = useNavigate();
  const { organizationSlug } = useParams({ strict: false });
  const createMutation = useCreateOrganization(userId);

  const { data: organizations = [] } = useOrganizationsQuery(userId);
  // The personal settings name none in their URL, nor does a page that is not found
  const current =
    organizations.find(({ slug }) => slug === organizationSlug) ??
    (userId ? findLastOrganization(userId, organizations) : undefined);

  // Optional, so neither loading nor a failure shows
  const { data: received = [], refetch: refetchReceived } =
    useReceivedInvitationsQuery(userId);
  // The two lists refresh separately, so an accepted invitation can still be here
  const receivedInvitations = received.filter(({ organization }) =>
    organizations.every(({ id }) => id !== organization.id),
  );

  const listedOrganizations = [
    ...organizations,
    ...receivedInvitations.map(({ organization }) => organization),
  ];

  const labelOf = (organization: Organization) =>
    getOrganizationLabel(organization, organizations);

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);

  return {
    organizations,
    /** What the page is about, or what `/` would open. Missing only while loading. */
    current,
    /**
     * For the sidebar, which is outside `OrganizationGate`. Pages take theirs from
     * `useTenantScope()`, which is never null.
     */
    scope: userId && current ? { userId, organizationId: current.id } : null,
    labelOf,
    /** Only to organizations the user is not in. */
    receivedInvitations,
    /** The user's and those of the invitations, to tell apart equal names. */
    listedOrganizations,
    // Only the state of the mutation. Calling it directly would not open the
    // organization.
    creation: {
      error: createMutation.error,
      isPending: createMutation.isPending,
      isSuccess: createMutation.isSuccess,
      submittedSlug: createMutation.variables?.slug,
    },
    isCreateDialogOpen,
    triggerRef,

    /** For when the menu opens, because nothing polls. */
    refreshReceivedInvitations() {
      void refetchReceived({ cancelRefetch: false });
    },

    openCreateDialog() {
      createMutation.reset();
      setIsCreateDialogOpen(true);
    },
    closeCreateDialog() {
      if (!createMutation.isPending) setIsCreateDialogOpen(false);
    },

    /** `onCloseAutoFocus` of the menu and the dialog. */
    restoreFocus(event: Event) {
      event.preventDefault();
      focusFirstReachable(triggerRef.current, fallbackFocusRef.current);
    },

    createOrganization(input: CreateOrganizationInput) {
      createMutation.mutate(input, {
        onSuccess: async ({ slug }) => {
          await navigate({
            to: "/$organizationSlug",
            params: { organizationSlug: slug },
          });
          // Last, because it returns the focus to the switcher, and the next page can
          // have another one
          setIsCreateDialogOpen(false);
        },
      });
    },
  };
}
