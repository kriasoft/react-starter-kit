/**
 * Focuses the first element that can take the focus, for a menu or dialog that
 * closes after its opener was removed, or became inert in a closed sidebar. The
 * focus would otherwise drop to `<body>`.
 */
export function focusFirstReachable(
  ...elements: (HTMLElement | null | undefined)[]
) {
  elements
    .find((element) => element?.isConnected && !element.closest("[inert]"))
    ?.focus();
}
