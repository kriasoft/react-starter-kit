import { infra, type Settings } from "./infra";

export const settings: Settings = {
  stackName: "example-infra",
  projectSlug: "example",
  stages: {
    staging: {},
    production: {},
  },
};

export default infra(settings);
