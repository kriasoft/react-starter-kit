# ADR-0035 One shared stylesheet, one palette per app

## Context

The shadcn CLI edits one CSS file, the one `packages/ui/components.json` names. Current components depend on that CSS: without `shadcn/tailwind.css`, variants such as `data-open:` do not match the `data-state` that Radix sets, and nothing reports it. Teams that start from this kit change colors first, and later merge its updates.

The site follows the system setting without JavaScript, and its Content Security Policy blocks inline scripts. The app has a theme control and a `.dark` class. One dark palette cannot serve both selectors.

## Decision

- `packages/ui/styles.css` holds what an upstream update may change: the imports of Tailwind, `shadcn/tailwind.css`, animations and the font, the `@theme inline` mapping, the base layer, and the `@source` of its own components.
- Each app's `styles/globals.css` holds the values of the color tokens and the radius. It loads after the shared file, so its values win over any the CLI adds there.
- Each app decides what `dark:` means. The shared file must not define the variant.
- Components in `packages/ui` stay as the CLI writes them, apart from the postprocessing and the React 19 forms. Customize with tokens, `className`, or a component in the app.

## Alternatives

- **Everything in the shared file**, as shadcn's monorepo template does – the site would still need a second dark palette, and a kit update would conflict with the colors a team has changed.
- **Everything in each app** – the CLI's CSS changes would reach neither, and each has to be copied twice.
- **`shadcn eject`** instead of the `shadcn` dependency – saves about a hundred packages that never ship, but new components can need variants that the copied CSS lacks.

## Consequences

- The `shadcn` dependency provides both the CSS and the CLI that `ui:add` and `ui:update` run, so the two match. Update it before the components, which always come from the current registry.
- A palette change means editing both apps.
- `shadcn apply` changes the style and the shared file, but not the colors that the apps show. Copy those.
