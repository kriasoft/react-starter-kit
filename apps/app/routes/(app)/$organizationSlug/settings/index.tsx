import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/(app)/$organizationSlug/settings/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$organizationSlug/settings/general",
      params,
      replace: true,
    });
  },
});
