import type { CSSProperties } from "react";

// Text needs 4.5:1 on each background it is used on (WCAG AA).
export const colors = {
  primary: "#0062cc",
  danger: "#c82333",
  text: "#32325d",
  textMuted: "#525f7f",
  textLight: "#5f6c85",
  border: "#e6e8eb",
  background: "#f6f9fc",
  white: "#ffffff",
  panel: "#f8f9fa",
  panelBorder: "#e9ecef",
  warning: "#fff3cd",
  warningBorder: "#ffeaa7",
} as const;

export const heading: CSSProperties = {
  fontSize: "24px",
  fontWeight: "600",
  color: colors.text,
  margin: "0 0 24px",
};

export const paragraph: CSSProperties = {
  fontSize: "16px",
  lineHeight: "24px",
  color: colors.textMuted,
  margin: "0 0 16px",
};
