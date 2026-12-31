import type { MessageDescriptor } from "@lingui/core";
import { msg, plural, select } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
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
import { User as UserIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { authConfig } from "#lib/auth-config";
import { getAvatarInitial } from "#lib/avatar-initial";
import { focusFirstReachable } from "#lib/focus";
import { translate } from "#lib/i18n";
import {
  assignableRoles,
  canManage,
  getRoleLabel,
  hasRole,
} from "#lib/member-roles";
import { useMemberLimit } from "#lib/queries/billing";
import {
  useLeaveOrganization,
  useRemoveMember,
  useUpdateMemberRole,
} from "#lib/queries/member";
import {
  type Member,
  useMembersQuery,
  useOrganizationLabel,
} from "#lib/queries/organization";
import type { TenantScope } from "#lib/queries/session";

interface Confirmation {
  title: MessageDescriptor;
  description: MessageDescriptor;
  confirmLabel: MessageDescriptor;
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
  const { t, i18n } = useLingui();
  const { data, error } = useMembersQuery(scope);
  const { limit } = useMemberLimit(scope);
  const organizationLabel = useOrganizationLabel(scope);
  const updateRole = useUpdateMemberRole(scope);
  const remove = useRemoveMember(scope);
  const leave = useLeaveOrganization(scope);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  // Separate from `confirmation`, which stays while the dialog animates out
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false);
  const [announcement, setAnnouncement] = useState<MessageDescriptor>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmationTriggerRef = useRef<HTMLElement>(null);

  // A failed refresh keeps the roster, so the focused control and the result of the
  // last change stay in place. Losing access does not: the roster is not theirs to see
  const message = error && (error.message || t(authConfig.errors.genericError));
  const errorMessage =
    data === null
      ? t`You don’t have access to this workspace. Switch to another one in the sidebar.`
      : message && t`Could not load members: ${message}`;

  if (!data) {
    return errorMessage ? (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">
        <Trans>Loading members...</Trans>
      </p>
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
    if (isBusy) return false;
    updateRole.reset();
    remove.reset();
    leave.reset();
    setAnnouncement(undefined);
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
    const memberLabel = labelOf(member);
    const name = getName(member);
    const { email } = member.user;
    const isSelf = member.userId === scope.userId;
    const save = () =>
      updateRole.mutate(
        { memberId: member.id, role },
        {
          onSuccess: () => {
            setAnnouncement(
              isSelf
                ? msg`${select(role, {
                    owner: "Your role is now Owner.",
                    admin: "Your role is now Admin.",
                    member: "Your role is now Member.",
                    other: `Your role is now ${role}.`,
                  })}`
                : msg`${select(role, {
                    owner: `The role of ${memberLabel} is now Owner.`,
                    admin: `The role of ${memberLabel} is now Admin.`,
                    member: `The role of ${memberLabel} is now Member.`,
                    other: `The role of ${memberLabel} is now ${role}.`,
                  })}`,
            );
            if (isSelf) focusHeadingFrom(trigger);
          },
        },
      );

    if (isSelf) {
      openConfirmation(trigger, {
        title: msg`${select(role, {
          admin: "Change your role to Admin?",
          member: "Change your role to Member?",
          other: `Change your role to ${role}?`,
        })}`,
        description: msg`You lose permissions right away, and cannot give them back to yourself.`,
        confirmLabel: msg`Change role`,
        isDestructive: true,
        onConfirm: save,
      });
    } else if (role === "owner") {
      openConfirmation(trigger, {
        title: msg`Make ${name} an owner?`,
        // The title already shows the email of a member without a name
        description:
          name === email
            ? msg`This member gets full control of ${organizationLabel}, and can remove you.`
            : msg`${email} gets full control of ${organizationLabel}, and can remove you.`,
        confirmLabel: msg`Make owner`,
        isDestructive: false,
        onConfirm: save,
      });
    } else if (prepareAction()) {
      save();
    }
  }

  function confirmRemoval(trigger: HTMLElement, member: Member) {
    const memberLabel = labelOf(member);
    const name = getName(member);
    const { email } = member.user;
    openConfirmation(trigger, {
      title: msg`Remove ${name}?`,
      description:
        name === email
          ? msg`This member loses access to ${organizationLabel} and needs a new invitation to come back.`
          : msg`${email} loses access to ${organizationLabel} and needs a new invitation to come back.`,
      confirmLabel: msg`Remove`,
      isDestructive: true,
      onConfirm: () =>
        remove.mutate(
          { memberId: member.id },
          {
            onSuccess: () => {
              setAnnouncement(msg`${memberLabel} removed.`);
              focusHeadingFrom(trigger);
            },
          },
        ),
    });
  }

  function confirmLeave(trigger: HTMLElement) {
    openConfirmation(trigger, {
      title: msg`Leave ${organizationLabel}?`,
      description: msg`You’ll lose access to this workspace immediately.`,
      confirmLabel: msg`Leave`,
      isDestructive: true,
      onConfirm: () => leave.mutate(),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            <Trans>Team</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          {t(memberCountMessage(data.members.length, data.total, limit))}
        </CardDescription>
      </CardHeader>
      <CardContent className="@container">
        {/* Always mounted: a live region must exist before its text changes to be announced */}
        <div aria-live="assertive">
          {(failure || errorMessage) && (
            <p className="mb-2 text-sm text-destructive">
              {failure?.message || errorMessage || t`Something went wrong.`}
            </p>
          )}
        </div>
        <output aria-live="polite" className="sr-only">
          {announcement && t(announcement)}
        </output>
        {/* Once rows fit on one line, they share columns as wide as their longest text */}
        <ul
          role="list"
          className={cn(
            "gap-x-3 divide-y @lg:grid",
            hasActions
              ? "@lg:grid-cols-[auto_1fr_auto_auto]"
              : "@lg:grid-cols-[auto_1fr_auto]",
          )}
        >
          {rows.map(({ member, isSelf, roleOptions, canRemove, canLeave }) => {
            const { email } = member.user;
            const name = getName(member);
            const memberLabel = labelOf(member);
            const isUpdating =
              updateRole.isPending &&
              updateRole.variables.memberId === member.id;
            const isRemoving =
              remove.isPending && remove.variables.memberId === member.id;

            return (
              <li
                key={member.id}
                className="flex items-start gap-3 py-3 @lg:col-span-full @lg:grid @lg:grid-cols-subgrid @lg:items-center"
              >
                <Avatar aria-hidden>
                  <AvatarFallback>
                    {/* As in the account menu */}
                    {member.user.name?.trim() ? (
                      getAvatarInitial(name)
                    ) : (
                      <UserIcon className="size-4" />
                    )}
                  </AvatarFallback>
                </Avatar>
                {/* Wraps the controls under the name, not under the avatar */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2 @lg:contents">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="text-sm font-medium wrap-anywhere">
                      {name}
                      {isSelf && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          <Trans>(you)</Trans>
                        </span>
                      )}
                    </p>
                    {name !== email && (
                      <p className="text-xs wrap-anywhere text-muted-foreground">
                        {email}
                      </p>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2 @lg:contents">
                    <div
                      className={cn(
                        "shrink-0",
                        hasActions
                          ? "min-w-26 sm:min-w-28"
                          : "@lg:justify-self-end",
                      )}
                    >
                      {roleOptions.length > 0 ? (
                        <RoleSelect
                          memberLabel={memberLabel}
                          role={
                            isUpdating ? updateRole.variables.role : member.role
                          }
                          options={roleOptions}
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
                          {translate(i18n, getRoleLabel(member.role))}
                        </span>
                      )}
                    </div>
                    {hasActions && (
                      <div className="flex items-center justify-end sm:min-w-22 @lg:-ms-1">
                        {canRemove && (
                          <Button
                            variant="ghost"
                            className="text-destructive hover:text-destructive max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                            // The visible word stays first, so a voice user can still find the control
                            aria-label={
                              isRemoving
                                ? t`Remove ${memberLabel} (removing)`
                                : t`Remove ${memberLabel}`
                            }
                            aria-disabled={isBusy}
                            onClick={({ currentTarget }) =>
                              confirmRemoval(currentTarget, member)
                            }
                          >
                            {/* Same text while busy: a longer one reflows the row */}
                            <Trans>Remove</Trans>
                          </Button>
                        )}
                        {canLeave && (
                          <Button
                            variant="outline"
                            className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                            aria-label={
                              leave.isPending
                                ? t`Leave ${organizationLabel} (leaving)`
                                : undefined
                            }
                            aria-disabled={isBusy}
                            onClick={({ currentTarget }) =>
                              confirmLeave(currentTarget)
                            }
                          >
                            <Trans>Leave</Trans>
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
            // Focus returns after the close animation. By then the trigger may be gone.
            focusFirstReachable(
              confirmationTriggerRef.current,
              headingRef.current,
            );
          }}
        >
          <DialogHeader>
            <DialogTitle className="leading-snug wrap-anywhere">
              {confirmation && t(confirmation.title)}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {confirmation && t(confirmation.description)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="lg" className="max-sm:h-11">
                <Trans>Cancel</Trans>
              </Button>
            </DialogClose>
            <Button
              variant={confirmation?.isDestructive ? "destructive" : "default"}
              size="lg"
              className="max-sm:h-11"
              onClick={() => {
                if (!isConfirmationOpen) return; // A double click, while animating out
                setIsConfirmationOpen(false);
                confirmation?.onConfirm();
              }}
            >
              {confirmation && t(confirmation.confirmLabel)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const getName = ({ user }: Member) => user.name?.trim() || user.email;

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
  memberLabel,
  role,
  options,
  isBusy,
  onChange,
}: {
  memberLabel: string;
  role: string;
  options: string[];
  isBusy: boolean;
  onChange: (role: string, trigger: HTMLElement) => void;
}) {
  const { t, i18n } = useLingui();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <Select
      value={role}
      open={open}
      // Refused while busy, but the trigger stays enabled so that it keeps focus
      onOpenChange={(next) => setOpen(next && !isBusy)}
      onValueChange={(next) => {
        if (triggerRef.current) onChange(next, triggerRef.current);
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        aria-label={t`Role of ${memberLabel}`}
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
            {translate(i18n, getRoleLabel(option))}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Says when only part of the team is loaded, rather than a total the list cannot show. */
function memberCountMessage(
  shown: number,
  total: number,
  limit?: number,
): MessageDescriptor {
  if (shown < total) return msg`Showing ${shown} of ${total}`;
  if (limit === undefined) {
    return msg`${plural(total, { one: "# member", other: "# members" })}`;
  }
  // After a downgrade, "7 of 5" would read as a mistake
  if (total > limit) {
    return msg`${plural(total, { one: "# member", other: "# members" })}, but the plan includes ${limit}. Everyone keeps access.`;
  }
  return msg`${total} of ${plural(limit, { one: "# member", other: "# members" })}`;
}
