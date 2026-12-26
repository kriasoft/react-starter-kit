import type { ReactNode } from "react";
import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "react-email";

interface EmailLayoutProps {
  preview: string;
  children: ReactNode;
  appName?: string;
  appUrl?: string;
}

// Text needs 4.5:1 on each background it is used on (WCAG AA).
const colors = {
  primary: "#0062cc",
  danger: "#c82333",
  text: "#32325d",
  textMuted: "#525f7f",
  textLight: "#5f6c85",
  border: "#e6e8eb",
  background: "#f6f9fc",
  white: "#ffffff",
  warning: "#fff3cd",
  warningBorder: "#ffeaa7",
} as const;

export function EmailLayout({
  preview,
  children,
  appName = "React Starter Kit",
  appUrl = "https://example.com",
}: EmailLayoutProps) {
  return (
    <Html>
      <Head />
      <Preview>{preview}</Preview>
      <Body style={main}>
        <Container style={container}>
          {/* The name as text, not a logo: it shows where images are blocked, and
              there is no file to host and replace. */}
          <Section style={header}>
            <Text style={headerText}>{appName}</Text>
          </Section>

          {/* Main Content */}
          <Section style={content}>{children}</Section>

          {/* Footer */}
          <Hr style={hr} />
          <Section style={footer}>
            <Text style={footerText}>
              If you didn't expect this email, you can safely ignore it.
              <br />
              {/* Last and without a period, which would stick to the URL in plain text */}
              Sent by{" "}
              <Link href={appUrl} style={footerLink}>
                {appName}
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const main = {
  margin: "0",
  backgroundColor: colors.background,
  fontFamily:
    '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Ubuntu,sans-serif',
};

const container = {
  backgroundColor: colors.white,
  margin: "0 auto",
  padding: "20px 0 48px",
  marginBottom: "64px",
  maxWidth: "600px",
  // Long addresses and names must not widen the email on a phone.
  wordBreak: "break-word" as const,
};

const header = {
  padding: "0 24px",
  textAlign: "center" as const,
  borderBottom: `1px solid ${colors.border}`,
  paddingBottom: "20px",
  marginBottom: "32px",
};

const headerText = {
  fontSize: "16px",
  fontWeight: "600",
  color: colors.textMuted,
  margin: "0",
};

const content = {
  padding: "0 24px",
};

const hr = {
  borderColor: colors.border,
  margin: "20px 0",
};

const footer = {
  padding: "0 24px",
};

const footerText = {
  color: colors.textLight,
  fontSize: "12px",
  lineHeight: "16px",
  textAlign: "center" as const,
  margin: "0",
};

const footerLink = {
  color: colors.primary,
  textDecoration: "underline",
};

export { colors };
