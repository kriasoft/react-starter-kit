import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";

import type { Theme } from "#lib/theme";

export const THEME_OPTIONS: ReadonlyArray<{
  value: Theme;
  label: string;
  icon: LucideIcon;
}> = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];
