import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

import { focusFirstReachable } from "#lib/focus";
import {
  getOrganizationLabel,
  type OrganizationSummary,
} from "#lib/organization-names";
import {
  type CreateOrganizationInput,
  organizationsQueryOptions,
  useCreateOrganization,
  useIsActivatingOrganization,
  useOrganizationsQuery,
  useSwitchOrganization,
} from "#lib/queries/organization";
import {
  getCachedSession,
  isValidSession,
  type SessionData,
  useSessionQuery,
} from "#lib/queries/session";
import { usePathChange } from "#lib/use-path-change";

type SwitcherContextValue = ReturnType<typeof useSwitcherState>;

const SwitcherContext = createContext<SwitcherContextValue | null>(null);

/** The switcher, its failure notice and the create dialog. */
export function useOrganizationSwitcher(): SwitcherContextValue {
  const context = use(SwitcherContext);
  if (!context) throw new Error("OrganizationSwitcherProvider is missing");
  return context;
}

export function OrganizationSwitcherProvider({
  fallbackFocusRef,
  children,
}: {
  /** Takes the focus while the switcher is in a closed sidebar. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  // Kept while `revalidateSession()` empties the cache, or the name would flicker.
  // The gap is `undefined`; `null` means signed out.
  const { data: sessionData } = useSessionQuery();
  const [lastSessionData, setLastSessionData] = useState(sessionData);
  if (sessionData !== undefined && sessionData !== lastSessionData) {
    setLastSessionData(sessionData);
  }
  const session = isValidSession(lastSessionData) ? lastSessionData : undefined;

  return (
    // Keyed, so that the next user does not get a draft or a failed switch of
    // the previous one.
    <SwitcherStateProvider
      key={session?.user.id ?? "signed-out"}
      session={session}
      fallbackFocusRef={fallbackFocusRef}
    >
      {children}
    </SwitcherStateProvider>
  );
}

function SwitcherStateProvider({
  session,
  fallbackFocusRef,
  children,
}: {
  session: SessionData | undefined;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const switcher = useSwitcherState(session, fallbackFocusRef);

  return (
    <SwitcherContext value={switcher}>
      {children}
      {/* Here, not in the switcher, which a closed sidebar makes inert and so
          silent. Always mounted, or its first message is not announced.
          `aria-live` repeats what the role implies, because it is what keeps Radix
          from hiding the element while the create dialog closes. */}
      <output
        aria-live="polite"
        data-slot="organization-announcement"
        className="sr-only"
      >
        {switcher.announcement}
      </output>
    </SwitcherContext>
  );
}

function useSwitcherState(
  session: SessionData | undefined,
  fallbackFocusRef: RefObject<HTMLElement | null>,
) {
  const queryClient = useQueryClient();
  const { data: current, isError, fetchStatus } = useSessionQuery();
  // Not `isPaused`: a paused refetch that resumes on reconnect has not answered
  // yet, and the cached session can predate the failed switch.
  const isSessionUnconfirmed = isError || fetchStatus !== "idle";
  const userId = session?.user.id;
  const switchMutation = useSwitchOrganization(userId);
  const createMutation = useCreateOrganization(userId);
  // Creating, joining, leaving and deleting count too: each changes the active
  // organization.
  const isSwitching = useIsActivatingOrganization(userId);

  const { data: organizations = [] } = useOrganizationsQuery(userId);
  const activeId = session?.session.activeOrganizationId ?? null;

  const active = organizations.find(({ id }) => id === activeId);

  const labelOf = (organization: OrganizationSummary) =>
    getOrganizationLabel(organization, organizations);

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusTrigger = () =>
    focusFirstReachable(triggerRef.current, fallbackFocusRef.current);

  // The next page can have another switcher, which would take the open menu over
  usePathChange("leave", () => setIsMenuOpen(false));

  // A failure notice belongs to the page it appeared on.
  const { isError: hasSwitchFailed, reset: dismissFailedSwitch } =
    switchMutation;
  usePathChange("leave", () => {
    if (hasSwitchFailed) dismissFailedSwitch();
  });

  // Another tab has since made the same switch. Dismissed rather than hidden, or
  // the notice would return with the next switch. Read from the query, because
  // the `session` prop can be one render behind the failure.
  const isSwitchTargetActive =
    hasSwitchFailed &&
    !isSessionUnconfirmed &&
    isValidSession(current) &&
    current.session.activeOrganizationId === switchMutation.variables?.id;
  useEffect(() => {
    if (isSwitchTargetActive) dismissFailedSwitch();
  }, [isSwitchTargetActive, dismissFailedSwitch]);

  /**
   * Where the user is after a mutation. Not always where it was meant to lead,
   * because another tab can switch too. This render predates the result, so read
   * the cache.
   */
  function getCachedActiveOrganization() {
    const cached = getCachedSession(queryClient);
    if (!isValidSession(cached)) return undefined;

    const { queryKey } = organizationsQueryOptions(userId);
    const knownOrganizations =
      queryClient.getQueryData(queryKey) ?? organizations;
    const active = knownOrganizations.find(
      ({ id }) => id === cached.session.activeOrganizationId,
    );
    // The guard is about to move the user elsewhere
    if (!active) return undefined;
    return {
      id: active.id,
      label: getOrganizationLabel(active, knownOrganizations),
      knownOrganizations,
    };
  }

  return {
    organizations,
    active,
    /**
     * For the sidebar, which is outside `OrganizationGate`. Pages take theirs from
     * `useTenantScope()`, which is never null.
     */
    scope: userId && active ? { userId, organizationId: active.id } : null,
    labelOf,
    // Only the state of the mutations. Calling them directly would bypass the
    // focus and the announcements below.
    failedSwitch:
      switchMutation.isError && !isSwitchTargetActive
        ? { error: switchMutation.error, target: switchMutation.variables }
        : null,
    creation: {
      error: createMutation.error,
      isPending: createMutation.isPending,
      isSuccess: createMutation.isSuccess,
    },
    isSwitching,
    isSessionUnconfirmed,
    isMenuOpen,
    isCreateDialogOpen,
    announcement,
    triggerRef,
    focusTrigger,

    openMenu() {
      if (!isSwitching) setIsMenuOpen(true);
    },
    closeMenu() {
      setIsMenuOpen(false);
    },
    openCreateDialog() {
      if (isSwitching) return;
      createMutation.reset();
      setIsCreateDialogOpen(true);
    },
    closeCreateDialog() {
      if (!createMutation.isPending) setIsCreateDialogOpen(false);
    },

    /** For a change that the switcher did not make. */
    announceActiveOrganization() {
      const active = getCachedActiveOrganization();
      setAnnouncement(active ? `Now in ${active.label}` : "");
    },

    /** `onCloseAutoFocus` of the menu and the dialog. */
    restoreFocus(event: Event) {
      event.preventDefault();
      focusTrigger();
    },

    switchTo(target: OrganizationSummary) {
      if (isSwitching) return;

      setAnnouncement(`Switching to ${labelOf(target)}`);
      switchMutation.mutate(target, {
        onSuccess: () => {
          const active = getCachedActiveOrganization();
          if (!active) return setAnnouncement("");
          const verb = active.id === target.id ? "Switched to" : "Now in";
          setAnnouncement(`${verb} ${active.label}`);
        },
        // The failure notice is an alert, which announces itself.
        onError: () => setAnnouncement(""),
      });
    },
    createOrganization(
      input: CreateOrganizationInput,
      onError: (error: Error) => void,
    ) {
      createMutation.mutate(input, {
        onError,
        onSuccess: (created) => {
          setIsCreateDialogOpen(false);
          dismissFailedSwitch();
          const active = getCachedActiveOrganization();
          if (!active) return;
          const verb =
            active.id === created.id ? "Created and switched to" : "Created";
          setAnnouncement(
            `${verb} ${getOrganizationLabel(created, active.knownOrganizations)}`,
          );
        },
      });
    },
  };
}
