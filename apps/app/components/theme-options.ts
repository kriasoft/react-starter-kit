import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";

import type { Theme } from "#lib/theme";

export const THEME_OPTIONS: ReadonlyArray<{
  value: Theme;
  label: MessageDescriptor;
  icon: LucideIcon;
}> = [
  { value: "light", label: msg`Light`, icon: Sun },
  { value: "dark", label: msg`Dark`, icon: Moon },
  { value: "system", label: msg`System`, icon: Monitor },
];
