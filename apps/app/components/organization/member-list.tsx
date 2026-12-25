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

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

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
 * What the viewer could not undo alone asks for confirmation. Other role changes
 * do not.
 */
export function MemberList({ scope }: { scope: TenantScope }) {
  const { data, isPending, error } = useMembersQuery(scope);
  const { isSwitching } = useOrganizationSwitcher();
  const organizationLabel = useActiveOrganizationLabel();
  const updateRole = useUpdateMemberRole(scope);
  const remove = useRemoveMember(scope);
  const leave = useLeaveOrganization(scope.userId);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  // Apart from the content, which stays while the dialog animates out
  const [isConfirming, setIsConfirming] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const controlRef = useRef<HTMLElement>(null);

  if (isPending) {
    return <p className="text-sm text-muted-foreground">Loading members...</p>;
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorStatus(error) === 403
          ? "You don’t have access to this organization. Switch to another one in the header."
          : `Could not load members: ${error.message}`}
      </p>
    );
  }

  // Missing if beyond the loaded page. The list is then read-only.
  const viewerRole = data.members.find(
    ({ userId }) => userId === scope.userId,
  )?.role;
  // Owners in a partial list are a lower bound: two of them rule out the viewer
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
      roles: assignableRoles(viewerRole, member.role, isSelf && mayBeLastOwner),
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

  function start() {
    if (isBusy || isSwitching) return false;
    updateRole.reset();
    remove.reset();
    leave.reset();
    setAnnouncement("");
    return true;
  }

  function confirm(control: HTMLElement, next: Confirmation) {
    if (!start()) return;
    controlRef.current = control;
    setConfirmation(next);
    setIsConfirming(true);
  }

  /** Moves focus to the heading, unless the user has already moved it elsewhere. */
  function focusHeadingFrom(control: HTMLElement) {
    if (
      document.activeElement === control ||
      document.activeElement === document.body
    ) {
      headingRef.current?.focus();
    }
  }

  function changeRole(control: HTMLElement, member: Member, role: string) {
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
            if (isSelf) focusHeadingFrom(control);
          },
        },
      );

    if (isSelf) {
      confirm(control, {
        title: `Change your role to ${ROLE_LABELS[role]}?`,
        description:
          "You lose permissions right away, and cannot give them back to yourself.",
        confirmLabel: "Change role",
        isDestructive: true,
        onConfirm: save,
      });
    } else if (role === "owner") {
      confirm(control, {
        title: `Make ${name} an owner?`,
        description: `${member.user.email} gets full control of ${organizationLabel}, and can remove you.`,
        confirmLabel: "Make owner",
        isDestructive: false,
        onConfirm: save,
      });
    } else if (start()) {
      save();
    }
  }

  function confirmRemoval(control: HTMLElement, member: Member) {
    const label = labelOf(member);
    confirm(control, {
      title: `Remove ${label}?`,
      description: `${member.user.email} loses access to ${organizationLabel}. To come back, they need a new invitation.`,
      confirmLabel: "Remove",
      isDestructive: true,
      onConfirm: () =>
        remove.mutate(
          { memberId: member.id },
          {
            onSuccess: () => {
              setAnnouncement(`${label} removed.`);
              focusHeadingFrom(control);
            },
          },
        ),
    });
  }

  function confirmLeave(control: HTMLElement) {
    confirm(control, {
      title: `Leave ${organizationLabel}?`,
      description:
        "You lose access right away. To come back, you need a new invitation.",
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
          {memberCount(data.members.length, data.total)}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Both always mounted and with `aria-live`, or Radix hides them from
            screen readers until the dialog has animated out. */}
        <div aria-live="assertive">
          {failure && (
            <p className="mb-2 text-sm text-destructive">
              {failure.message || "Something went wrong."}
            </p>
          )}
        </div>
        <output aria-live="polite" className="sr-only">
          {announcement}
        </output>
        <ul className="divide-y">
          {rows.map(({ member, isSelf, roles, canRemove, canLeave }) => {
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
                className="flex items-start gap-3 py-3 sm:items-center"
              >
                <Avatar aria-hidden>
                  <AvatarFallback>
                    {Array.from(name)[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {/* Wraps the controls under the name, not under the avatar */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-40">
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
                      {roles.length > 0 ? (
                        <RoleSelect
                          label={label}
                          role={
                            isUpdating ? updateRole.variables.role : member.role
                          }
                          roles={roles}
                          disabled={isSwitching}
                          isBusy={isBusy}
                          onChange={(role, trigger) =>
                            changeRole(trigger, member, role)
                          }
                        />
                      ) : (
                        <span
                          className={cn(
                            "block py-2 text-sm text-muted-foreground",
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
                            aria-label={`${isRemoving ? "Removing" : "Remove"} ${label}`}
                            aria-disabled={isBusy}
                            disabled={isSwitching}
                            onClick={({ currentTarget }) =>
                              confirmRemoval(currentTarget, member)
                            }
                          >
                            {isRemoving ? "Removing..." : "Remove"}
                          </Button>
                        )}
                        {canLeave && (
                          <Button
                            variant="outline"
                            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                            aria-disabled={isBusy}
                            disabled={isSwitching}
                            onClick={({ currentTarget }) =>
                              confirmLeave(currentTarget)
                            }
                          >
                            {leave.isPending ? "Leaving..." : "Leave"}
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

      <Dialog open={isConfirming} onOpenChange={setIsConfirming}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The answer can arrive first, and take the control away
            const control = controlRef.current;
            (control?.isConnected ? control : headingRef.current)?.focus();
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
                if (!isConfirming) return; // A double click, while animating out
                setIsConfirming(false);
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

/** The name, with the email where names repeat: controls and announcements must tell members apart. */
const labelOf = (member: Member) => {
  const { email } = member.user;
  const name = getName(member);
  return name === email ? email : `${name} (${email})`;
};

/** Better Auth stores roles as a comma-separated list, and the plugin reads it so. */
const hasRole = (role: string | undefined, name: string) =>
  role?.split(",").some((part) => part.trim() === name) ?? false;

/** A typed character that Radix matches against the options, not Space or a shortcut. */
const isTypeahead = (event: KeyboardEvent) =>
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
  roles,
  disabled,
  isBusy,
  onChange,
}: {
  label: string;
  role: string;
  roles: string[];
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
          if (!open && isTypeahead(event)) event.preventDefault();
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
        {roles.map((option) => (
          <SelectItem key={option} value={option} className="max-sm:min-h-11">
            {ROLE_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const canManage = (role: string | undefined) =>
  hasRole(role, "owner") || hasRole(role, "admin");

/**
 * Roles the viewer may give a member, or none. Only an owner may change an owner
 * or make one, and the last owner cannot step down.
 */
function assignableRoles(
  viewerRole: string | undefined,
  role: string,
  isLastOwner: boolean,
): string[] {
  if (!canManage(viewerRole)) return [];
  if (hasRole(viewerRole, "owner")) {
    return hasRole(role, "owner") && isLastOwner
      ? []
      : ["owner", "admin", "member"];
  }
  return hasRole(role, "owner") ? [] : ["admin", "member"];
}

/** The query fetches one page, so say so rather than a count the list can't back up. */
function memberCount(shown: number, total: number): string {
  if (shown < total) return `Showing ${shown} of ${total}`;
  return `${total} member${total === 1 ? "" : "s"}`;
}
