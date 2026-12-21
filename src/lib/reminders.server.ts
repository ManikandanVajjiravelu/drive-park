/**
 * Arrival reminders: claim due bookings and send one reminder per booking.
 *
 * Server-only. `claim_due_reminders(now_ts)` atomically stamps `reminder_sent_at`, so this
 * helper never claims the same booking twice; a failed email keeps the claim (counted as
 * failed) and is never retried. Logs carry only the `[reminders]` route prefix and fixed
 * reason codes — never tokens, emails, reservation/driver ids, slot names, message bodies
 * or raw error messages.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";

export type ClaimedReminderRow = {
  id: string;
  driver_id: string;
  slot_id: string;
  start_time: string;
  end_time: string;
  slot_name: string;
  slot_area: string;
};

export type ArrivalReminderRun =
  | { ok: true; claimed: number; sent: number; failed: number }
  | { ok: false; claimed: 0; sent: 0; failed: 0 };

type NotificationInsert = {
  user_id: string;
  type: "arrival_reminder";
  title: string;
  body: string;
  link: string;
};

/**
 * Narrow server boundary for the two calls the generated database types do not cover yet
 * (new RPC) or that are deliberately loose (service-role insert / auth admin lookup).
 * The database functions and column grants are what enforce access.
 */
type RemindersDb = {
  rpc: (
    fn: "claim_due_reminders",
    args: { now_ts: string },
  ) => PromiseLike<{ data: ClaimedReminderRow[] | null; error?: unknown }>;
  from: (table: "notifications") => {
    insert: (values: NotificationInsert) => PromiseLike<{ error?: unknown }>;
  };
  auth: {
    admin: {
      getUserById: (
        id: string,
      ) => PromiseLike<{
        data: { user?: { email?: string | null } | null } | null;
        error?: unknown;
      }>;
    };
  };
};

/** Fixed reasons a failed send may log; anything else is reported as "unexpected". */
const FIXED_EMAIL_FAILURES = new Set([
  "recipient_suppressed",
  "not_configured",
  "invalid_input",
  "bad_request",
  "provider_error",
  "timeout",
]);

function emailFailureReason(reason: unknown): string {
  return typeof reason === "string" && FIXED_EMAIL_FAILURES.has(reason) ? reason : "unexpected";
}

function logEmailFailed(reason: string): void {
  console.warn(`[reminders] email not sent reason=${reason}`);
}

function logNotificationFailed(): void {
  console.warn("[reminders] notification not saved reason=db_error");
}

function logClaimFailed(): void {
  console.warn("[reminders] claim failed reason=db_error");
}

/**
 * IST-formatted start time for the email and the in-app notification (same shape as
 * emails.functions.ts). An unparseable value falls back to the raw string so the message
 * still has non-empty text; callers only ever pass timestamptz strings from the claim RPC.
 */
export function formatReminderStartTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Claim due reminders and notify each driver once: in-app notification always, email when
 * the driver has an address. Returns email counts: `sent` accepted by the provider,
 * `failed = claimed - sent` (provider failure, timeout, missing email, unexpected error).
 */
export async function runArrivalReminders(now: Date = new Date()): Promise<ArrivalReminderRun> {
  const db = supabaseAdmin as unknown as RemindersDb;

  let rows: ClaimedReminderRow[];
  try {
    const { data, error } = await db.rpc("claim_due_reminders", { now_ts: now.toISOString() });
    if (error) {
      logClaimFailed();
      return { ok: false, claimed: 0, sent: 0, failed: 0 };
    }
    rows = data ?? [];
  } catch {
    logClaimFailed();
    return { ok: false, claimed: 0, sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;

  for (const row of rows) {
    const startTime = formatReminderStartTime(row.start_time);

    // In-app notification first: it must arrive even when email fails. Best effort; a
    // failed insert is logged with a fixed code and does not change the email counts.
    try {
      const { error } = await db.from("notifications").insert({
        user_id: row.driver_id,
        type: "arrival_reminder",
        title: "Your parking starts soon",
        body: `Your booking at ${row.slot_name} starts at ${startTime}. Show your entry pass when you arrive.`,
        link: `/reservations?r=${row.id}`,
      });
      if (error) logNotificationFailed();
    } catch {
      logNotificationFailed();
    }

    // Driver address comes from the auth admin API (same pattern as host-notify); missing
    // email or a failed lookup counts as failed and logs the fixed no_email reason.
    let email: string | null = null;
    try {
      const { data: user, error } = await db.auth.admin.getUserById(row.driver_id);
      if (!error && typeof user?.user?.email === "string") email = user.user.email;
    } catch {
      email = null;
    }
    if (!email) {
      failed += 1;
      logEmailFailed("no_email");
      continue;
    }

    try {
      const result = await sendTemplateEmail("arrival-reminder", email, {
        idempotencyKey: `arrival-reminder-${row.id}`,
        templateData: {
          reservationId: row.id,
          slotName: row.slot_name,
          area: row.slot_area,
          startTime,
        },
      });
      if (result.sent) {
        sent += 1;
      } else {
        failed += 1;
        logEmailFailed(emailFailureReason(result.reason));
      }
    } catch {
      failed += 1;
      logEmailFailed("unexpected");
    }
  }

  return { ok: true, claimed: rows.length, sent, failed };
}
