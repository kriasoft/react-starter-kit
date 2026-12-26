import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui";
import { type KeyboardEvent, useRef, useState } from "react";

import { getErrorStatus } from "#lib/errors";
import { formatCount } from "#lib/format-count";
import {
  assignableRoles,
  canManage,
  hasRole,
  ROLE_LABELS,
} from "#lib/member-roles";
import { useMemberLimit } from "#lib/queries/billing";
import {
  useLeaveOrganization,
  useRemoveMember,
  useUpdateMemberRole,
} from "#lib/queries/member";
import {
  type Member,
  useActiveOrganizationLabel,
  useMembersQuery,
} from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

import { useOrganizationSwitcher } from "./organization-switcher-context";

interface Confirmation {
  title: string;
  description: string;
  confirmLabel: string;
  isDestructive: boolean;
  onConfirm: () => void;
}

/**
 * The team, with the actions the viewer may take on each member. The plugin
 * decides and refuses the rest; these rules only keep those refusals out of
 * sight, so they must match `update-member-role`, `remove-member` and `leave`.
 *
 * Removing, leaving, changing your own role and making an owner ask for
 * confirmation. Other role changes do not.
 */
export function MemberList({ scope }: { scope: TenantScope }) {
  const { data, error } = useMembersQuery(scope);
  const { limit } = useMemberLimit(scope);
  const { isSwitching } = useOrganizationSwitcher();
  const organizationLabel = useActiveOrganizationLabel();
  const updateRole = useUpdateMemberRole(scope);
  const remove = useRemoveMember(scope);
  const leave = useLeaveOrganization(scope.userId);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  // Separate from `confirmation`, which stays while the dialog animates out
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmationTriggerRef = useRef<HTMLElement>(null);

  // A failed refresh keeps the roster, so the focused control and the result of the
  // last change stay in place. Losing access does not: the roster is not theirs to see
  const forbidden = getErrorStatus(error) === 403;
  const errorMessage = error
    ? forbidden
      ? "You don’t have access to this organization. Switch to another one in the sidebar."
      : `Could not load members: ${error.message}`
    : undefined;

  if (!data || forbidden) {
    return errorMessage ? (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading members...</p>
    );
  }

  // Undefined if the viewer is beyond the loaded page, which hides every control
  const viewerRole = data.members.find(
    ({ userId }) => userId === scope.userId,
  )?.role;
  // A partial list can hide owners, so two in view are the only proof of more than one
  const ownerCount = data.members.filter(({ role }) =>
    hasRole(role, "owner"),
  ).length;
  const mayBeLastOwner = ownerCount <= 1;

  // aria-disabled, not disabled, so that focus stays: see RoleSelect
  const isBusy = updateRole.isPending || remove.isPending || leave.isPending;
  const failure = updateRole.error ?? remove.error ?? leave.error;

  const rows = data.members.map((member) => {
    const isSelf = member.userId === scope.userId;
    return {
      member,
      isSelf,
      roleOptions: assignableRoles(
        viewerRole,
        member.role,
        isSelf && mayBeLastOwner,
      ),
      canRemove:
        !isSelf &&
        canManage(viewerRole) &&
        (!hasRole(member.role, "owner") || hasRole(viewerRole, "owner")),
      canLeave: isSelf && !(hasRole(member.role, "owner") && mayBeLastOwner),
    };
  });
  // Reserved only when some row has a button, so a list of none has no gap
  const hasActions = rows.some(
    ({ canRemove, canLeave }) => canRemove || canLeave,
  );

  function prepareAction() {
    if (isBusy || isSwitching) return false;
    updateRole.reset();
    remove.reset();
    leave.reset();
    setAnnouncement("");
    return true;
  }

  function openConfirmation(trigger: HTMLElement, next: Confirmation) {
    if (!prepareAction()) return;
    confirmationTriggerRef.current = trigger;
    setConfirmation(next);
    setIsConfirmationOpen(true);
  }

  /** Moves focus to the heading, unless the user has already moved it elsewhere. */
  function focusHeadingFrom(trigger: HTMLElement) {
    if (
      document.activeElement === trigger ||
      document.activeElement === document.body
    ) {
      headingRef.current?.focus();
    }
  }

  function changeRole(trigger: HTMLElement, member: Member, role: string) {
    const label = labelOf(member);
    const isSelf = member.userId === scope.userId;
    const save = () =>
      updateRole.mutate(
        { memberId: member.id, role },
        {
          onSuccess: () => {
            setAnnouncement(
              `${isSelf ? "Your role" : `The role of ${label}`} is now ${ROLE_LABELS[role]}.`,
            );
            if (isSelf) focusHeadingFrom(trigger);
          },
        },
      );

    if (isSelf) {
      openConfirmation(trigger, {
        title: `Change your role to ${ROLE_LABELS[role]}?`,
        description:
          "You lose permissions right away, and cannot give them back to yourself.",
        confirmLabel: "Change role",
        isDestructive: true,
        onConfirm: save,
      });
    } else if (role === "owner") {
      openConfirmation(trigger, {
        title: `Make ${getName(member)} an owner?`,
        description: `${subjectOf(member)} gets full control of ${organizationLabel}, and can remove you.`,
        confirmLabel: "Make owner",
        isDestructive: false,
        onConfirm: save,
      });
    } else if (prepareAction()) {
      save();
    }
  }

  function confirmRemoval(trigger: HTMLElement, member: Member) {
    const label = labelOf(member);
    openConfirmation(trigger, {
      title: `Remove ${getName(member)}?`,
      description: `${subjectOf(member)} loses access to ${organizationLabel}. To come back, they need a new invitation.`,
      confirmLabel: "Remove",
      isDestructive: true,
      onConfirm: () =>
        remove.mutate(
          { memberId: member.id },
          {
            onSuccess: () => {
              setAnnouncement(`${label} removed.`);
              focusHeadingFrom(trigger);
            },
          },
        ),
    });
  }

  function confirmLeave(trigger: HTMLElement) {
    openConfirmation(trigger, {
      title: `Leave ${organizationLabel}?`,
      description: "You’ll lose access to this organization immediately.",
      confirmLabel: "Leave",
      isDestructive: true,
      onConfirm: () => leave.mutate(scope.organizationId),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            Team
          </h2>
        </CardTitle>
        <CardDescription>
          {memberCount(data.members.length, data.total, limit)}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Always mounted: a live region must exist before its text changes to be announced */}
        <div aria-live="assertive">
          {(failure || errorMessage) && (
            <p className="mb-2 text-sm text-destructive">
              {failure?.message || errorMessage || "Something went wrong."}
            </p>
          )}
        </div>
        <output aria-live="polite" className="sr-only">
          {announcement}
        </output>
        <ul role="list" className="@container divide-y">
          {rows.map(({ member, isSelf, roleOptions, canRemove, canLeave }) => {
            const { email } = member.user;
            const name = getName(member);
            const label = labelOf(member);
            const isUpdating =
              updateRole.isPending &&
              updateRole.variables.memberId === member.id;
            const isRemoving =
              remove.isPending && remove.variables.memberId === member.id;

            return (
              <li
                key={member.id}
                className="flex items-start gap-3 py-3 @lg:items-center"
              >
                <Avatar aria-hidden>
                  <AvatarFallback>
                    {Array.from(name)[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {/* Wraps the controls under the name, not under the avatar */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="text-sm font-medium wrap-anywhere">
                      {name}
                      {isSelf && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          (you)
                        </span>
                      )}
                    </p>
                    {name !== email && (
                      <p className="text-xs wrap-anywhere text-muted-foreground">
                        {email}
                      </p>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {/* Fixed widths keep the columns aligned across rows */}
                    <div
                      className={cn("shrink-0", hasActions && "w-26 sm:w-28")}
                    >
                      {roleOptions.length > 0 ? (
                        <RoleSelect
                          label={label}
                          role={
                            isUpdating ? updateRole.variables.role : member.role
                          }
                          options={roleOptions}
                          disabled={isSwitching}
                          isBusy={isBusy}
                          onChange={(role, trigger) =>
                            changeRole(trigger, member, role)
                          }
                        />
                      ) : (
                        <span
                          className={cn(
                            "block text-sm text-muted-foreground",
                            hasActions && "sm:px-3",
                          )}
                        >
                          {ROLE_LABELS[member.role] ?? member.role}
                        </span>
                      )}
                    </div>
                    {hasActions && (
                      <div className="flex items-center justify-end sm:min-w-22">
                        {canRemove && (
                          <Button
                            variant="ghost"
                            className="text-destructive hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                            // The visible word stays first, so a voice user can still find the control
                            aria-label={`Remove ${label}${isRemoving ? " (removing)" : ""}`}
                            aria-disabled={isBusy}
                            disabled={isSwitching}
                            onClick={({ currentTarget }) =>
                              confirmRemoval(currentTarget, member)
                            }
                          >
                            {/* Same text while busy: a longer one reflows the row */}
                            Remove
                          </Button>
                        )}
                        {canLeave && (
                          <Button
                            variant="outline"
                            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                            aria-label={
                              leave.isPending
                                ? `Leave ${organizationLabel} (leaving)`
                                : undefined
                            }
                            aria-disabled={isBusy}
                            disabled={isSwitching}
                            onClick={({ currentTarget }) =>
                              confirmLeave(currentTarget)
                            }
                          >
                            Leave
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>

      <Dialog open={isConfirmationOpen} onOpenChange={setIsConfirmationOpen}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Focus returns after the close animation. By then the trigger may be gone,
            // or disabled by a pending leave.
            const trigger = confirmationTriggerRef.current;
            const usable =
              trigger?.isConnected && !trigger.matches(":disabled")
                ? trigger
                : null;
            (usable ?? headingRef.current)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="leading-snug wrap-anywhere">
              {confirmation?.title}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {confirmation?.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="lg" className="max-sm:h-11">
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant={confirmation?.isDestructive ? "destructive" : "default"}
              size="lg"
              className="max-sm:h-11"
              disabled={isSwitching}
              onClick={() => {
                if (!isConfirmationOpen) return; // A double click, while animating out
                setIsConfirmationOpen(false);
                confirmation?.onConfirm();
              }}
            >
              {confirmation?.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const getName = ({ user }: Member) => user.name?.trim() || user.email;

/** The subject of a confirmation sentence: the email, or "This member" when the title shows it. */
const subjectOf = (member: Member) =>
  getName(member) === member.user.email ? "This member" : member.user.email;

/** The name with its email, so members who share a name stay apart. The email alone when it is the name. */
const labelOf = (member: Member) => {
  const { email } = member.user;
  const name = getName(member);
  return name === email ? email : `${name} (${email})`;
};

/** A typed character that Radix matches against the options, not Space or a shortcut. */
const isTypeaheadKey = (event: KeyboardEvent) =>
  event.key.length === 1 &&
  event.key !== " " &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.altKey;

/**
 * The role picker. Shown with `aria-disabled` while busy, because `disabled`
 * would drop the focus; while busy it does not open.
 */
function RoleSelect({
  label,
  role,
  options,
  disabled,
  isBusy,
  onChange,
}: {
  label: string;
  role: string;
  options: string[];
  disabled: boolean;
  isBusy: boolean;
  onChange: (role: string, trigger: HTMLElement) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <Select
      value={role}
      open={open}
      // Refused while busy, but the trigger stays enabled so that it keeps focus
      onOpenChange={(next) => setOpen(next && !isBusy)}
      disabled={disabled}
      onValueChange={(next) => {
        if (triggerRef.current) onChange(next, triggerRef.current);
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        aria-label={`Role of ${label}`}
        aria-disabled={isBusy}
        // Radix chooses on a letter typed at the closed picker, which would grant a
        // role without the menu opening. Inside the open menu, letters still match.
        onKeyDown={(event) => {
          if (!open && isTypeaheadKey(event)) event.preventDefault();
        }}
        className="w-full max-sm:data-[size=default]:h-11 focus-visible:ring-foreground/50 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
      >
        <SelectValue />
      </SelectTrigger>
      {/* At least as wide as the trigger, aligned to its left edge */}
      <SelectContent
        position="popper"
        align="start"
        className="min-w-(--radix-select-trigger-width)"
      >
        {options.map((option) => (
          <SelectItem key={option} value={option} className="max-sm:min-h-11">
            {ROLE_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Says when only part of the team is loaded, rather than a total the list cannot show. */
function memberCount(shown: number, total: number, limit?: number): string {
  if (shown < total) return `Showing ${shown} of ${total}`;
  if (limit === undefined) return formatCount(total, "member");
  // After a downgrade, "7 of 5" would read as a mistake
  if (total > limit) {
    return `${formatCount(total, "member")}, but the plan includes ${limit}. Everyone keeps access.`;
  }
  return `${total} of ${formatCount(limit, "member")}`;
}
