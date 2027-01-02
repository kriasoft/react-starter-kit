import { Trans, useLingui } from "@lingui/react/macro";
import { Label, ToggleGroup, ToggleGroupItem } from "@repo/ui";
import { Palette } from "lucide-react";
import { useId } from "react";

import { THEME_OPTIONS } from "#components/theme-options";
import { useTheme } from "#lib/theme";

import { CardFrame } from "./card-parts";

export function AppearanceCard() {
  const { t } = useLingui();
  const { theme, setTheme } = useTheme();
  const themeLabelId = useId();

  return (
    <CardFrame
      icon={Palette}
      title={t`Appearance`}
      description={t`Saved in this browser only.`}
    >
      <div className="@container">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            {/* Not a <label>: it names a radiogroup, which htmlFor can't target. */}
            <Label asChild>
              <span id={themeLabelId}>
                <Trans>Theme</Trans>
              </span>
            </Label>
            <p className="text-sm text-muted-foreground">
              <Trans>Choose light, dark, or follow your OS setting.</Trans>
            </p>
          </div>
          {/* type="single" brings radiogroup semantics and arrow keys, so no
              keyboard handling here. It emits "" when the active item is
              toggled off, which the lookup below ignores. */}
          <ToggleGroup
            type="single"
            spacing={1}
            value={theme}
            onValueChange={(value) => {
              const option = THEME_OPTIONS.find((o) => o.value === value);
              if (option) setTheme(option.value);
            }}
            aria-labelledby={themeLabelId}
            className="flex-wrap rounded-lg border bg-muted p-1"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className="gap-1.5 text-muted-foreground hover:bg-transparent hover:text-foreground max-sm:h-11 data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm"
              >
                <Icon className="@max-3xs:hidden" />
                {t(label)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>
    </CardFrame>
  );
}
