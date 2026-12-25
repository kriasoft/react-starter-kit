import { cn } from "@repo/ui";

/** Show it wherever a sign-out can fail: the user is still signed in then. */
export function SignOutAlert({
  error,
  className,
}: {
  error: Error;
  className?: string;
}) {
  return (
    <p
      role="alert"
      className={cn("text-sm wrap-anywhere text-destructive", className)}
    >
      Could not sign out: {error.message}
    </p>
  );
}
