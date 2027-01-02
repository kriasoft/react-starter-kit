import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui";
import { type LucideIcon } from "lucide-react";
import { type ReactNode, type Ref } from "react";

import { getUiMessage } from "#lib/error-messages";

export function CardFrame({
  icon: Icon,
  title,
  headingRef,
  description,
  className,
  children,
}: {
  icon: LucideIcon;
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  description: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Icon className="size-5" />
          <CardTitle>
            <h2
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className={headingRef ? "outline-none" : undefined}
            >
              {title}
            </h2>
          </CardTitle>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {/* Flex gap, not space-y-4: the hidden <LiveStatus> would otherwise add space */}
      <CardContent className="gap-4">{children}</CardContent>
    </Card>
  );
}

export function ErrorAlert({
  error,
  message,
}: {
  error: Error;
  message?: MessageDescriptor;
}) {
  const { t } = useLingui();

  return (
    <p role="alert" className="text-sm text-destructive">
      {t(message ?? getUiMessage(error))}
    </p>
  );
}

/** Mount it before the message, or the first one is not announced. */
export function LiveStatus({ children }: { children: string }) {
  return (
    <output
      className={
        children
          ? "block text-sm wrap-anywhere text-muted-foreground"
          : "sr-only"
      }
    >
      {children}
    </output>
  );
}
