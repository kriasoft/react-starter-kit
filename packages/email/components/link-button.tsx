import type { CSSProperties } from "react";
import { Button, Section, Text } from "react-email";

import { colors, paragraph } from "./styles";

interface LinkButtonProps {
  href: string;
  children: string;
  color?: string;
}

/** A button, with its URL below for when the button does not work. */
export function LinkButton({
  href,
  children,
  color = colors.primary,
}: LinkButtonProps) {
  return (
    <>
      <Section style={buttonContainer}>
        <Button href={href} style={{ ...button, backgroundColor: color }}>
          {children}
        </Button>
      </Section>

      {/* Plain text already shows the URL next to the button's label. */}
      <Section data-skip-in-text="true">
        <Text style={paragraph}>
          Or copy and paste this URL into your browser:
        </Text>
        <Text style={linkText}>{href}</Text>
      </Section>
    </>
  );
}

const buttonContainer: CSSProperties = {
  textAlign: "center",
  margin: "32px 0",
};

const button: CSSProperties = {
  // Keeps the padding inside the button's maximum width on a narrow screen.
  boxSizing: "border-box",
  borderRadius: "6px",
  color: colors.white,
  fontSize: "16px",
  fontWeight: "600",
  textAlign: "center",
  padding: "12px 24px",
  lineHeight: "20px",
};

const linkText: CSSProperties = {
  fontSize: "14px",
  color: colors.textLight,
  wordBreak: "break-all",
  margin: "0 0 16px",
  padding: "12px",
  backgroundColor: colors.panel,
  borderRadius: "4px",
  border: `1px solid ${colors.panelBorder}`,
};
