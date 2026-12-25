import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui";
import { useRef, useState } from "react";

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
  // Not from a partial list, which can lack the other owner
  const hasOneOwner =
    data.members.length === data.total &&
    data.members.filter(({ role }) => role === "owner").length === 1;

  // Shown with `aria-disabled`, because `disabled` would drop the focus.
  const isBusy = updateRole.isPending || remove.isPending || leave.isPending;
  const failure = updateRole.error ?? remove.error ?? leave.error;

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

  /** The control goes with its row or role. Leaves a focus that has moved on. */
  function focusHeadingFrom(control: HTMLElement) {
    if (
      document.activeElement === control ||
      document.activeElement === document.body
    ) {
      headingRef.current?.focus();
    }
  }

  function changeRole(control: HTMLElement, member: Member, role: string) {
    const name = getName(member);
    const isSelf = member.userId === scope.userId;
    const save = () =>
      updateRole.mutate(
        { memberId: member.id, role },
        {
          onSuccess: () => {
            setAnnouncement(
              `${isSelf ? "Your role" : `The role of ${name}`} is now ${ROLE_LABELS[role]}.`,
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
    const name = getName(member);
    confirm(control, {
      title: `Remove ${name}?`,
      description: `${member.user.email} loses access to ${organizationLabel}. To come back, they need a new invitation.`,
      confirmLabel: "Remove",
      isDestructive: true,
      onConfirm: () =>
        remove.mutate(
          { memberId: member.id },
          {
            onSuccess: () => {
              setAnnouncement(`${name} removed.`);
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
          {data.members.map((member) => {
            const { email } = member.user;
            const name = getName(member);
            // Names can repeat
            const label = name === email ? email : `${name} (${email})`;
            const isSelf = member.userId === scope.userId;
            const roles = assignableRoles(
              viewerRole,
              member.role,
              isSelf && hasOneOwner,
            );
            const canRemove =
              !isSelf &&
              canManage(viewerRole) &&
              (member.role !== "owner" || viewerRole === "owner");
            const canLeave =
              isSelf && !(member.role === "owner" && hasOneOwner);
            const isUpdating =
              updateRole.isPending &&
              updateRole.variables.memberId === member.id;
            const isRemoving =
              remove.isPending && remove.variables.memberId === member.id;

            return (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-3 py-3"
              >
                <Avatar aria-hidden>
                  <AvatarFallback>
                    {Array.from(name)[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-sm font-medium wrap-anywhere">
                    {name}
                    {isSelf && " (you)"}
                  </p>
                  {name !== email && (
                    <p className="text-xs wrap-anywhere text-muted-foreground">
                      {email}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {roles.length > 0 ? (
                    <select
                      aria-label={`Role of ${label}`}
                      className="h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-50 aria-disabled:opacity-50 max-sm:h-11"
                      value={
                        isUpdating ? updateRole.variables.role : member.role
                      }
                      aria-disabled={isBusy}
                      disabled={isSwitching}
                      onChange={({ currentTarget }) =>
                        changeRole(currentTarget, member, currentTarget.value)
                      }
                    >
                      {roles.map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {ROLE_LABELS[member.role] ?? member.role}
                    </span>
                  )}
                  {canRemove && (
                    <Button
                      variant="ghost"
                      className="max-sm:h-11 aria-disabled:opacity-50"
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
                      className="max-sm:h-11 aria-disabled:opacity-50"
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
              </li>
            );
          })}
        </ul>
      </CardContent>

      <Dialog open={isConfirming} onOpenChange={setIsConfirming}>
        <DialogContent
          className="sm:max-w-md"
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

const canManage = (role: string | undefined) =>
  role === "owner" || role === "admin";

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
  if (viewerRole === "owner") {
    return role === "owner" && isLastOwner ? [] : ["owner", "admin", "member"];
  }
  return role === "owner" ? [] : ["admin", "member"];
}

/** The query fetches one page, so say so rather than a count the list can't back up. */
function memberCount(shown: number, total: number): string {
  if (shown < total) return `Showing ${shown} of ${total}`;
  return `${total} member${total === 1 ? "" : "s"}`;
}
