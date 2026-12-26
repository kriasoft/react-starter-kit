/**
 * @file Lets a recipient turn off one category of optional email, with the token in
 * the email as permission. Whoever sends an optional email checks
 * `isEmailSuppressed()` first. See docs/adr/0024-email-suppression.md.
 */

import { emailSuppression, type Database, type EmailCategory } from "@repo/db";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

/** What one choice covers: one category of email to one address. */
export interface SuppressionKey {
  email: string;
  category: EmailCategory;
}

/**
 * Better Auth encrypts other values with the same secret. The prefix keeps one of
 * those from passing as a token, and a token from working for another category.
 */
const getTokenPrefix = (category: EmailCategory) => `unsubscribe:${category}:`;

/**
 * Lets whoever holds it make the choice, so send it only to the address.
 * Encrypted, not only signed, so that URLs and request logs do not show the
 * address. It does not expire: a link in an old email must still work.
 */
export function createUnsubscribeToken(
  secret: string,
  { email, category }: SuppressionKey,
): Promise<string> {
  return symmetricEncrypt({
    key: secret,
    data: getTokenPrefix(category) + email.toLowerCase(),
  });
}

/** What the token was made for, or undefined if this API did not make it. */
export async function readUnsubscribeToken(
  secret: string,
  token: string,
): Promise<SuppressionKey | undefined> {
  let data: string;
  try {
    // Authenticated: it throws for a changed token, and for one of another secret
    data = await symmetricDecrypt({ key: secret, data: token });
  } catch {
    return undefined;
  }
  const category = emailSuppression.category.enumValues.find((value) =>
    data.startsWith(getTokenPrefix(value)),
  );
  return (
    category && { email: data.slice(getTokenPrefix(category).length), category }
  );
}

const keyCondition = ({ email, category }: SuppressionKey) =>
  and(
    eq(emailSuppression.email, email.toLowerCase()),
    eq(emailSuppression.category, category),
  );

export async function isEmailSuppressed(
  db: Database,
  suppressionKey: SuppressionKey,
): Promise<boolean> {
  const rows = await db
    .select({ email: emailSuppression.email })
    .from(emailSuppression)
    .where(keyCondition(suppressionKey));
  return rows.length > 0;
}

export async function setEmailSuppressed(
  db: Database,
  suppressionKey: SuppressionKey,
  suppressed: boolean,
): Promise<void> {
  if (suppressed) {
    const { email, category } = suppressionKey;
    await db
      .insert(emailSuppression)
      .values({ email: email.toLowerCase(), category })
      .onConflictDoNothing();
  } else {
    await db.delete(emailSuppression).where(keyCondition(suppressionKey));
  }
}
