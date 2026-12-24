import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  getOrganizationLabel,
  type OrganizationSummary,
} from "#lib/organization-names";
import { useIsAcceptingInvitation } from "#lib/queries/invitation";
import {
  type CreateOrganizationInput,
  organizationsQueryOptions,
  useCreateOrganization,
  useOrganizationsQuery,
  useSwitchOrganization,
} from "#lib/queries/organization";
import {
  getCachedSession,
  isValidSession,
  type SessionData,
  useSessionQuery,
} from "#lib/queries/session";

type SwitcherContextValue = ReturnType<typeof useSwitcherState>;

const SwitcherContext = createContext<SwitcherContextValue | null>(null);

/** The switcher, its failure notice and the create dialog. */
export function useOrganizationSwitcher(): SwitcherContextValue {
  const context = use(SwitcherContext);
  if (!context) throw new Error("OrganizationSwitcherProvider is missing");
  return context;
}

export function OrganizationSwitcherProvider({
  children,
}: {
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
    >
      {children}
    </SwitcherStateProvider>
  );
}

function SwitcherStateProvider({
  session,
  children,
}: {
  session: SessionData | undefined;
  children: ReactNode;
}) {
  const switcher = useSwitcherState(session);

  return <SwitcherContext value={switcher}>{children}</SwitcherContext>;
}

function useSwitcherState(session: SessionData | undefined) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: current, isError, fetchStatus } = useSessionQuery();
  // Not `isPaused`: a paused refetch that resumes on reconnect has not answered
  // yet, and the cached session can predate the failed switch.
  const isSessionUnconfirmed = isError || fetchStatus !== "idle";
  const userId = session?.user.id;
  const switchMutation = useSwitchOrganization(userId);
  const createMutation = useCreateOrganization(userId);
  const isAccepting = useIsAcceptingInvitation();
  // Creating and joining count, because they switch to the organization too.
  const isSwitching =
    switchMutation.isPending || createMutation.isPending || isAccepting;

  const { data: organizations = [] } = useOrganizationsQuery(userId);
  const activeId = session?.session.activeOrganizationId ?? null;

  const labelOf = (organization: OrganizationSummary) =>
    getOrganizationLabel(organization, organizations);

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const triggerRef = useRef<HTMLButtonElement>(null);

  // A failure notice belongs to the page it appeared on.
  const { isError: hasSwitchFailed, reset: dismissFailedSwitch } =
    switchMutation;
  useEffect(() => {
    if (!hasSwitchFailed) return;
    return router.subscribe("onBeforeLoad", ({ pathChanged }) => {
      if (pathChanged) dismissFailedSwitch();
    });
  }, [hasSwitchFailed, dismissFailedSwitch, router]);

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
    activeId,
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

    /** `onCloseAutoFocus` of the menu and the dialog. */
    restoreFocus(event: Event) {
      event.preventDefault();
      triggerRef.current?.focus();
    },

    switchTo(target: OrganizationSummary) {
      if (isSwitching || target.id === activeId) return;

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
    createOrganization(input: CreateOrganizationInput) {
      createMutation.mutate(input, {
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
