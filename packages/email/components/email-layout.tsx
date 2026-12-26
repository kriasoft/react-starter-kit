import type { CSSProperties, ReactNode } from "react";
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

import { colors } from "./styles";

interface EmailLayoutProps {
  preview: string;
  children: ReactNode;
  appName: string;
  appUrl: string;
}

export function EmailLayout({
  preview,
  children,
  appName,
  appUrl,
}: EmailLayoutProps) {
  return (
    <Html>
      <Head />
      <Body style={main}>
        <Preview>{preview}</Preview>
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

const main: CSSProperties = {
  margin: "0",
  backgroundColor: colors.background,
  fontFamily:
    '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Ubuntu,sans-serif',
};

const container: CSSProperties = {
  backgroundColor: colors.white,
  margin: "0 auto 64px",
  padding: "20px 0 48px",
  maxWidth: "600px",
  // Long addresses and names must not widen the email on a phone.
  wordBreak: "break-word",
};

const header: CSSProperties = {
  padding: "0 24px 20px",
  textAlign: "center",
  borderBottom: `1px solid ${colors.border}`,
  marginBottom: "32px",
};

const headerText: CSSProperties = {
  fontSize: "16px",
  fontWeight: "600",
  color: colors.textMuted,
  margin: "0",
};

const content: CSSProperties = {
  padding: "0 24px",
};

const hr: CSSProperties = {
  borderColor: colors.border,
  margin: "20px 0",
};

const footer: CSSProperties = {
  padding: "0 24px",
};

const footerText: CSSProperties = {
  color: colors.textLight,
  fontSize: "12px",
  lineHeight: "16px",
  textAlign: "center",
  margin: "0",
};

const footerLink: CSSProperties = {
  color: colors.primary,
  textDecoration: "underline",
};
