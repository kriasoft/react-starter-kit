import { createFileRoute, redirect } from "@tanstack/react-router";

// For bookmarks
export const Route = createFileRoute("/(app)/members")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/members", replace: true });
  },
});
