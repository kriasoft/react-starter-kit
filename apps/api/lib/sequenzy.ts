const DEFAULT_SEQUENZY_API_URL =
  "https://api.sequenzy.com/api/v1/transactional/send";

export interface SequenzySendPayload {
  from: string;
  to: string | string[];
  subject: string;
  html?: string;
  text?: string;
}

export interface SequenzyClientOptions {
  apiKey: string;
  apiUrl?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function sendViaSequenzy(
  payload: SequenzySendPayload,
  options: SequenzyClientOptions,
): Promise<{ emailSendId?: string }> {
  const endpoint = options.apiUrl?.trim() || DEFAULT_SEQUENZY_API_URL;
  const body =
    payload.html ?? `<pre>${escapeHtml(payload.text ?? "")}</pre>`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      to: payload.to,
      from: payload.from,
      subject: payload.subject,
      body,
    }),
  });

  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    emailSendId?: string;
    error?: string;
  } | null;

  if (!response.ok || data?.success === false) {
    throw new Error(
      `Sequenzy API error (${response.status}): ${data?.error ?? "Request failed"}`,
    );
  }

  return { emailSendId: data?.emailSendId };
}
