import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";

import {
  type EmailSuppression,
  emailSuppressionQueryOptions,
  useSetEmailSuppressed,
} from "#lib/queries/email-suppression";

const APP_NAME = import.meta.env.VITE_APP_NAME;

// Outside the route groups: it needs no session, and works the same with one. In
// the app rather than the marketing site, because emails link to `APP_ORIGIN`,
// which in development is only the app.
export const Route = createFileRoute("/unsubscribe")({
  staticData: { title: "Email preferences" },
  // A malformed token becomes an empty one, which is not the same as none
  validateSearch: z.object({ token: z.string().optional().catch("") }),
  component: Unsubscribe,
});

function Unsubscribe() {
  const { token } = Route.useSearch();

  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-muted/40 p-6">
      <div className="flex w-full max-w-md flex-col gap-6">
        {/* Says who is asking, in every state. A document navigation, not a <Link>:
            only the edge router can answer "/" with the marketing page. */}
        <div className="space-y-1 text-center">
          <a
            href="/"
            className="font-semibold wrap-anywhere rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {APP_NAME}
          </a>
          <p className="text-sm text-muted-foreground">Email preferences</p>
        </div>
        {token === undefined ? (
          <Notice
            title="Use the link in an invitation email"
            description="To turn invitation emails off or back on, open the unsubscribe link at the end of any invitation email you got from us."
          />
        ) : token === "" ? (
          <InvalidLink />
        ) : (
          // Keyed, so that a result does not outlive its link
          <EmailChoice key={token} token={token} />
        )}
      </div>
    </main>
  );
}

function EmailChoice({ token }: { token: string }) {
  const { data, isLoadingError, isFetching, refetch } = useQuery(
    emailSuppressionQueryOptions(token),
  );
  // A retry clears the error. Remember it, or the notice would go meanwhile, and
  // the focus with it.
  const [hasFailed, setHasFailed] = useState(false);
  if (isLoadingError && !hasFailed) setHasFailed(true);

  if (data === null) return <InvalidLink focusTitle={hasFailed} />;
  if (!data) {
    if (!hasFailed) {
      return (
        <>
          <h1 className="sr-only">Email preferences</h1>
          <p className="text-center text-sm text-muted-foreground">
            Loading...
          </p>
        </>
      );
    }
    return (
      <Notice
        title="Could not load your choice"
        description="Nothing has changed. Check your connection and try again."
      >
        <Button
          size="lg"
          className="max-sm:h-11 aria-disabled:opacity-50"
          aria-disabled={isFetching} // Keeps the focus, unlike `disabled`
          onClick={() => {
            if (!isFetching) void refetch();
          }}
        >
          {isFetching ? "Loading..." : "Try again"}
        </Button>
      </Notice>
    );
  }

  const Choice = choices[data.category];
  return <Choice token={token} data={data} focusTitle={hasFailed} />;
}

interface ChoiceProps {
  token: string;
  data: EmailSuppression;
  focusTitle: boolean;
}

/**
 * Every category needs its own text. A new one fails to compile here, so that the
 * page cannot describe it as invitations.
 */
const choices: Record<
  EmailSuppression["category"],
  (props: ChoiceProps) => ReactNode
> = { invitation: InvitationChoice };

function InvitationChoice({ token, data, focusTitle }: ChoiceProps) {
  const { isSuppressed } = data;
  const change = useSetEmailSuppressed(token);
  const { reset } = change;
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Where the choice on the page came from. A refetch can bring one made in
  // another tab, which the page must not confirm as its own.
  const [shown, setShown] = useState<{
    isSuppressed: boolean;
    from: "load" | "here" | "elsewhere";
  }>({ isSuppressed, from: "load" });
  if (shown.isSuppressed !== isSuppressed) {
    const isOwn = !change.isError && change.variables === isSuppressed;
    setShown({ isSuppressed, from: isOwn ? "here" : "elsewhere" });
  }
  const isSavedHere = shown.from === "here";

  // The cleanup runs before the button is gone. Stable, or it would run after every
  // render.
  const focusTitleOnRemoval = useCallback((action: HTMLElement | null) => {
    return () => {
      if (action === document.activeElement) titleRef.current?.focus();
    };
  }, []);
  useLayoutEffect(() => {
    if (shown.from === "load" ? focusTitle : isSavedHere) {
      takeLostFocus(titleRef.current);
    }
    // Forget the last change made here, or a later refetch could revive its Undo
    // or its error
    if (shown.from === "elsewhere") reset();
  }, [shown, isSavedHere, focusTitle, reset]);

  const address = (
    <strong className="font-medium text-foreground">{data.email}</strong>
  );
  const form = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (change.isPending) return;
        change.mutate(!isSuppressed);
      }}
    >
      <Button
        // Another button for the opposite action, so that a key or press meant for
        // this one cannot trigger it
        key={String(isSuppressed)}
        ref={focusTitleOnRemoval}
        type="submit"
        size="lg"
        variant={isSuppressed || isSavedHere ? "outline" : "default"}
        // Wraps, because the longest label does not fit a 320px screen
        className="h-auto min-h-10 whitespace-normal py-2 max-sm:min-h-11 aria-disabled:opacity-50"
        aria-disabled={change.isPending}
      >
        {change.isPending
          ? "Saving..."
          : !isSuppressed
            ? "Unsubscribe"
            : isSavedHere
              ? "Undo"
              : "Turn invitation emails back on"}
      </Button>
      {/* Not when a refetch shows that the choice was saved after all */}
      {change.isError && change.variables !== isSuppressed && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {change.error.message} Try again.
        </p>
      )}
    </form>
  );

  return (
    <>
      <output className="sr-only">
        {shown.from === "elsewhere" &&
          `Invitation emails are now ${isSuppressed ? "off" : "on"}.`}
      </output>
      {isSuppressed ? (
        <Notice
          titleRef={titleRef}
          title="Invitation emails are off"
          description={
            <>
              {address} no longer gets invitation emails from any organization
              on {APP_NAME}.
            </>
          }
          note={
            <>
              People can still invite you, and are not told about this. If you
              already belong to an organization, you will not see those
              invitations in {APP_NAME} either.
              {isSavedHere &&
                " The link you used also turns the emails back on."}
            </>
          }
        >
          {form}
        </Notice>
      ) : isSavedHere ? (
        <Notice
          titleRef={titleRef}
          title="Invitation emails are on"
          description={
            <>
              {address} gets an email again when someone invites you to an
              organization on {APP_NAME}.
            </>
          }
        >
          {form}
        </Notice>
      ) : (
        <Notice
          titleRef={titleRef}
          title="Stop all invitation emails?"
          description={
            <>
              This stops invitation emails to {address} from every organization
              on {APP_NAME}.
            </>
          }
          note="It does not decline any invitation, and you still get sign-in codes."
        >
          {form}
        </Notice>
      )}
    </>
  );
}

function InvalidLink({ focusTitle }: { focusTitle?: boolean }) {
  return (
    <Notice
      titleRef={focusTitle ? takeLostFocus : undefined}
      title="This link doesn’t work"
      description="Open the unsubscribe link at the end of the email again. If you copied it, check that it is complete, or use the one in a newer email."
    />
  );
}

/** Not from a link or button that the visitor has moved on to meanwhile. */
function takeLostFocus(title: HTMLElement | null) {
  if (document.activeElement === document.body) title?.focus();
}

function Notice({
  titleRef,
  title,
  description,
  note,
  children,
}: {
  titleRef?: Ref<HTMLHeadingElement>;
  title: string;
  description: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl leading-tight wrap-anywhere">
          <h1 ref={titleRef} tabIndex={-1} className="outline-none">
            {title}
          </h1>
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          {description}
        </CardDescription>
      </CardHeader>
      {children && (
        <CardContent className="space-y-4">
          {/* Here, so that a card with and one without it keep the same button */}
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
          {children}
        </CardContent>
      )}
    </Card>
  );
}
