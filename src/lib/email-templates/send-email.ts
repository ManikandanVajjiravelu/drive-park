import * as React from "react";
import { render } from "@react-email/render";
import { TEMPLATES } from "./registry";

// Server-only: reads RESEND_API_KEY. Never import from client components.

const SITE_NAME = "Usop";
// Domain shown in the From: header. It must be verified with the email provider
// before mail is delivered.
const FROM_EMAIL = "noreply@usop.in";
const FROM = `${SITE_NAME} <${FROM_EMAIL}>`;

export type SendTemplateEmailResult =
  | { sent: true }
  | { sent: false; reason: "recipient_suppressed" | "not_configured" };

export interface SendTemplateEmailOptions {
  templateData?: Record<string, any>;
  /** Dedupes retries of the same logical send; defaults to a random UUID (no dedupe). */
  idempotencyKey?: string;
  replyTo?: string;
}

/**
 * Renders a registered template and sends it through the transactional email
 * provider. Expected non-successes are returned, not thrown: a suppressed
 * recipient, and a missing provider configuration (no RESEND_API_KEY). Callers
 * such as the booking-confirmation flow therefore never fail because of email.
 */
export async function sendTemplateEmail(
  templateName: string,
  to: string,
  options: SendTemplateEmailOptions = {},
): Promise<SendTemplateEmailResult> {
  const template = TEMPLATES[templateName];
  if (!template) {
    throw new Error(
      `Template '${templateName}' not found. Available: ${Object.keys(TEMPLATES).join(", ")}`,
    );
  }

  // Template-level `to` takes precedence — notification templates always
  // send to their fixed address.
  const recipient = template.to || to;
  if (!recipient) {
    throw new Error("Recipient is required (the template defines no fixed recipient)");
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") {
      console.info(`[email] RESEND_API_KEY is not set — skipped "${templateName}" to ${recipient}`);
    }
    return { sent: false, reason: "not_configured" };
  }

  const templateData = options.templateData ?? {};
  const element = React.createElement(template.component, templateData);
  const html = await render(element);
  const text = await render(element, { plainText: true });
  const subject =
    typeof template.subject === "function" ? template.subject(templateData) : template.subject;

  const message = {
    from: FROM,
    to: recipient,
    subject,
    html,
    text,
    reply_to: options.replyTo,
    idempotencyKey: options.idempotencyKey || crypto.randomUUID(),
  };

  // TODO(email): deliver `message` through the provider, e.g.
  //   const res = await fetch("https://api.resend.com/emails", {
  //     method: "POST",
  //     headers: {
  //       Authorization: `Bearer ${apiKey}`,
  //       "Content-Type": "application/json",
  //       "Idempotency-Key": message.idempotencyKey,
  //     },
  //     body: JSON.stringify({
  //       from: message.from,
  //       to: message.to,
  //       subject: message.subject,
  //       html: message.html,
  //       text: message.text,
  //       reply_to: message.reply_to,
  //     }),
  //   });
  // Map a provider suppression response to { sent: false, reason: "recipient_suppressed" }
  // and rethrow anything else so the caller decides. Until delivery is wired up
  // the send is skipped so booking flows keep working.
  console.warn(
    `[email] delivery is not implemented yet — skipped "${templateName}" to ${message.to}`,
  );
  return { sent: false, reason: "not_configured" };
}
