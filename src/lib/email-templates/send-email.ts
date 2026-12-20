import * as React from "react";
import { render } from "@react-email/render";
import { TEMPLATES } from "./registry";

// Server-only: reads RESEND_API_KEY. Never import from client components.

const SITE_NAME = "Usop";
// Domain shown in the From: header. It must be verified with the email provider
// before mail is delivered.
const FROM_EMAIL = "noreply@usop.in";
const FROM = `${SITE_NAME} <${FROM_EMAIL}>`;

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** Upper bound on how long we wait for Resend's HTTP response. */
export const EMAIL_SEND_TIMEOUT_MS = 10_000;

export type SendTemplateEmailFailureReason =
  // Kept in the union for compatibility with existing consumers; the Resend path
  // never emits it.
  | "recipient_suppressed"
  | "not_configured"
  | "invalid_input"
  | "bad_request"
  | "provider_error"
  | "timeout";

export type SendTemplateEmailResult =
  | { sent: true }
  | { sent: false; reason: SendTemplateEmailFailureReason };

export interface SendTemplateEmailOptions {
  templateData?: Record<string, any>;
  /**
   * Dedupes retries of the same logical send. When omitted (or blank), no
   * Idempotency-Key header is sent and the provider treats the call as a new send.
   */
  idempotencyKey?: string;
  replyTo?: string;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Log a failure with only fixed, non-PII facts: template name, fixed reason and, when
 * there is one, the HTTP status. Never log the recipient, subject, template data,
 * html/text, provider response body, API key or raw error message.
 */
function logFailure(
  templateName: string,
  reason: SendTemplateEmailFailureReason,
  status?: number,
): void {
  const statusText = status === undefined ? "" : ` status=${status}`;
  console.warn(`[email] send failed template="${templateName}" reason=${reason}${statusText}`);
}

/**
 * Renders a registered template and delivers it through Resend's HTTP API.
 *
 * Never throws into callers: every failure is returned as `{ sent: false, reason }` with
 * a fixed code, so booking and notification flows keep working when email is down or
 * misconfigured. `RESEND_API_KEY` is read per call so the runtime environment is
 * respected. Provider response bodies are never read or logged.
 */
export async function sendTemplateEmail(
  templateName: string,
  to: string,
  options: SendTemplateEmailOptions = {},
): Promise<SendTemplateEmailResult> {
  // Own-property lookup: prototype keys ("toString", etc.) must never resolve as templates.
  const template = Object.hasOwn(TEMPLATES, templateName) ? TEMPLATES[templateName] : undefined;
  if (!template) {
    console.warn("[email] send failed reason=invalid_input (unknown template)");
    return { sent: false, reason: "invalid_input" };
  }

  // Template-level `to` takes precedence — notification templates always
  // send to their fixed address.
  const rawRecipient = template.to || to;
  const recipient = typeof rawRecipient === "string" ? rawRecipient.trim() : "";
  if (!nonEmpty(recipient)) {
    logFailure(templateName, "invalid_input");
    return { sent: false, reason: "invalid_input" };
  }

  // Read per call and trim: values can be blank in an unset environment, and tests
  // (or a rotated runtime secret) must be able to change it without re-importing.
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") {
      console.info(`[email] RESEND_API_KEY is not set — skipped "${templateName}"`);
    }
    return { sent: false, reason: "not_configured" };
  }

  const templateData = options.templateData ?? {};
  let html = "";
  let text = "";
  let subject: unknown = "";
  try {
    const element = React.createElement(template.component, templateData);
    html = await render(element);
    text = await render(element, { plainText: true });
    subject =
      typeof template.subject === "function" ? template.subject(templateData) : template.subject;
  } catch {
    // Bad template data / a broken template is our input problem, not a provider outage.
    logFailure(templateName, "invalid_input");
    return { sent: false, reason: "invalid_input" };
  }

  // Validate the rendered message before any network call.
  if (!nonEmpty(subject) || !nonEmpty(html)) {
    logFailure(templateName, "invalid_input");
    return { sent: false, reason: "invalid_input" };
  }

  const replyTo = nonEmpty(options.replyTo) ? options.replyTo.trim() : undefined;
  const idempotencyKey = nonEmpty(options.idempotencyKey)
    ? options.idempotencyKey.trim()
    : undefined;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const payload: Record<string, string> = {
    from: FROM,
    to: recipient,
    subject,
    html,
    text,
  };
  if (replyTo) payload.reply_to = replyTo;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, EMAIL_SEND_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch {
    // Never log the raw error: it can carry request details, and never throw to callers.
    const reason: SendTemplateEmailFailureReason = timedOut ? "timeout" : "provider_error";
    logFailure(templateName, reason);
    return { sent: false, reason };
  } finally {
    clearTimeout(timer);
  }

  if (response.ok) return { sent: true };

  // Response bodies are deliberately not read: only the status decides the fixed reason.
  const status = typeof response.status === "number" ? response.status : undefined;
  const reason: SendTemplateEmailFailureReason =
    status !== undefined && status >= 400 && status < 500 ? "bad_request" : "provider_error";
  logFailure(templateName, reason, status);
  return { sent: false, reason };
}
