/**
 * Arrival-reminder cron route, with the service-role client and sendTemplateEmail mocked
 * (no network, no DB, no real email).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RpcCall = { fn: string; args: Record<string, unknown> };
type EmailCall = { templateName: string; to: string; options: Record<string, unknown> };
type NotificationRow = Record<string, unknown>;
type ClaimRow = {
  id: string;
  driver_id: string;
  slot_id: string;
  start_time: string;
  end_time: string;
  slot_name: string;
  slot_area: string;
};

const mock = vi.hoisted(() => ({
  tokenOk: true as boolean | null,
  tokenError: null as unknown,
  claimRows: [] as ClaimRow[],
  claimError: null as unknown,
  rpcCalls: [] as RpcCall[],
  notifications: [] as NotificationRow[],
  notificationError: null as unknown,
  getUserCalls: [] as string[],
  getUserError: null as unknown,
  emailsByDriver: {} as Record<string, string | null>,
  emailCalls: [] as EmailCall[],
  emailResult: { sent: true } as { sent: boolean; reason?: string },
  emailThrows: false,
  emailThrowMessage: "",
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (fn: string, args: Record<string, unknown>) => {
      mock.rpcCalls.push({ fn, args });
      if (fn === "verify_internal_token") {
        if (mock.tokenError) return Promise.resolve({ data: null, error: mock.tokenError });
        return Promise.resolve({ data: mock.tokenOk, error: null });
      }
      if (fn === "claim_due_reminders") {
        if (mock.claimError) return Promise.resolve({ data: null, error: mock.claimError });
        return Promise.resolve({ data: mock.claimRows, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected rpc" } });
    },
    from: (table: string) => {
      if (table !== "notifications") throw new Error(`unexpected table in route: ${table}`);
      return {
        insert: (values: NotificationRow) => {
          mock.notifications.push(values);
          return Promise.resolve({ error: mock.notificationError });
        },
      };
    },
    auth: {
      admin: {
        getUserById: (id: string) => {
          mock.getUserCalls.push(id);
          if (mock.getUserError) return Promise.resolve({ data: null, error: mock.getUserError });
          const email = mock.emailsByDriver[id] ?? null;
          return Promise.resolve({ data: { user: email ? { email } : null }, error: null });
        },
      },
    },
  },
}));

vi.mock("@/lib/email-templates/send-email", () => ({
  sendTemplateEmail: (
    templateName: string,
    to: string,
    options: Record<string, unknown> = {},
  ) => {
    mock.emailCalls.push({ templateName, to, options });
    if (mock.emailThrows) return Promise.reject(new Error(mock.emailThrowMessage));
    return Promise.resolve(mock.emailResult);
  },
}));

const TOKEN = "reminders-test-token-sentinel-0123456789abcdef";
const RESEND_KEY = "re_test_reminders_key_123";
const NOW = new Date("2026-12-21T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const START_1 = "2026-12-21T10:30:00.000Z";
const START_2 = "2026-12-21T10:35:00.000Z";
const SLOT_1 = "Anna Nagar Covered Bay";
const SLOT_2 = "Adyar Riverside Bay";
const AREA_1 = "Anna Nagar West, Chennai";
const AREA_2 = "Adyar";
const EMAIL_1 = "driver1@example.com";
const EMAIL_2 = "driver2@example.com";

type RemindersHandlers = {
  handlers: { POST: (args: { request: Request }) => Promise<Response> };
};

const authHeaders = (token: string = TOKEN) => ({ authorization: `Bearer ${token}` });

function row(overrides: Partial<ClaimRow> = {}): ClaimRow {
  return {
    id: "r-1",
    driver_id: "drv-1",
    slot_id: "slot-1",
    start_time: START_1,
    end_time: "2026-12-21T11:30:00.000Z",
    slot_name: SLOT_1,
    slot_area: AREA_1,
    ...overrides,
  };
}

const expectedStart = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

async function postReminders(headers: Record<string, string> = {}): Promise<Response> {
  const { Route } = await import("@/routes/api/public/cron/reminders");
  const handlers = (Route.options.server as RemindersHandlers).handlers;
  return handlers.POST({
    request: new Request("http://x/api/public/cron/reminders", { method: "POST", headers }),
  });
}

type ConsoleKey = "log" | "info" | "warn" | "error";
type ConsoleSpy = { mock: { calls: unknown[][] } };
let consoleSpies: Record<ConsoleKey, ConsoleSpy>;
const originalKey = process.env.RESEND_API_KEY;

const loggedText = (): string => {
  const keys: ConsoleKey[] = ["log", "info", "warn", "error"];
  return keys
    .flatMap((key) => consoleSpies[key].mock.calls.flat())
    .map((value) =>
      typeof value === "string"
        ? value
        : value instanceof Error
          ? `${value.name}: ${value.message}`
          : JSON.stringify(value),
    )
    .join("\n");
};

const resetMock = () => {
  mock.tokenOk = true;
  mock.tokenError = null;
  mock.claimRows = [];
  mock.claimError = null;
  mock.rpcCalls = [];
  mock.notifications = [];
  mock.notificationError = null;
  mock.getUserCalls = [];
  mock.getUserError = null;
  mock.emailsByDriver = {};
  mock.emailCalls = [];
  mock.emailResult = { sent: true };
  mock.emailThrows = false;
  mock.emailThrowMessage = "";
};

beforeEach(() => {
  resetMock();
  process.env.RESEND_API_KEY = RESEND_KEY;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  consoleSpies = {
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    info: vi.spyOn(console, "info").mockImplementation(() => {}),
    warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalKey;
});

describe("POST /api/public/cron/reminders", () => {
  it("rejects a missing or malformed Authorization header before any RPC", async () => {
    const cases: Array<Record<string, string>> = [
      {},
      { authorization: "Basic abc" },
      { authorization: "Bearer " },
    ];
    for (const headers of cases) {
      const res = await postReminders(headers);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("Unauthorized");
    }
    expect(mock.rpcCalls).toHaveLength(0);
    expect(mock.getUserCalls).toHaveLength(0);
    expect(mock.notifications).toHaveLength(0);
    expect(mock.emailCalls).toHaveLength(0);
  });

  it("rejects an unverifiable token after calling verify_internal_token for 'reminders_cron'", async () => {
    mock.tokenOk = false;
    let res = await postReminders(authHeaders());
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("Unauthorized");
    expect(mock.rpcCalls).toEqual([
      { fn: "verify_internal_token", args: { _name: "reminders_cron", _token: TOKEN } },
    ]);
    expect(mock.notifications).toHaveLength(0);
    expect(mock.emailCalls).toHaveLength(0);

    mock.rpcCalls = [];
    mock.tokenOk = null;
    mock.tokenError = { message: "db down" };
    res = await postReminders(authHeaders("wrong-token-sentinel"));
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("Unauthorized");
    expect(mock.rpcCalls).toEqual([
      {
        fn: "verify_internal_token",
        args: { _name: "reminders_cron", _token: "wrong-token-sentinel" },
      },
    ]);
    expect(mock.notifications).toHaveLength(0);
    expect(mock.emailCalls).toHaveLength(0);
  });

  it("returns 503 without claiming when RESEND_API_KEY is missing or blank", async () => {
    for (const value of [undefined, "", "   "]) {
      if (value === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = value;
      mock.rpcCalls = [];

      const res = await postReminders(authHeaders());

      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ ok: false, error: "email_not_configured" });
      expect(mock.rpcCalls.map((call) => call.fn)).toEqual(["verify_internal_token"]);
      expect(mock.getUserCalls).toHaveLength(0);
      expect(mock.notifications).toHaveLength(0);
      expect(mock.emailCalls).toHaveLength(0);
    }
  });

  it("claims due rows, sends one email and one in-app notification each, and returns counts without PII", async () => {
    mock.claimRows = [
      row(),
      row({
        id: "r-2",
        driver_id: "drv-2",
        slot_id: "slot-2",
        start_time: START_2,
        end_time: "2026-12-21T11:35:00.000Z",
        slot_name: SLOT_2,
        slot_area: AREA_2,
      }),
    ];
    mock.emailsByDriver = { "drv-1": EMAIL_1, "drv-2": EMAIL_2 };

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const raw = await res.text();
    const body = JSON.parse(raw);
    expect(body).toEqual({ ok: true, claimed: 2, sent: 2, failed: 0 });
    expect(Object.keys(body).sort()).toEqual(["claimed", "failed", "ok", "sent"]);

    expect(mock.rpcCalls).toEqual([
      { fn: "verify_internal_token", args: { _name: "reminders_cron", _token: TOKEN } },
      { fn: "claim_due_reminders", args: { now_ts: NOW_ISO } },
    ]);

    expect(mock.emailCalls).toEqual([
      {
        templateName: "arrival-reminder",
        to: EMAIL_1,
        options: {
          idempotencyKey: "arrival-reminder-r-1",
          templateData: {
            reservationId: "r-1",
            slotName: SLOT_1,
            area: AREA_1,
            startTime: expectedStart(START_1),
          },
        },
      },
      {
        templateName: "arrival-reminder",
        to: EMAIL_2,
        options: {
          idempotencyKey: "arrival-reminder-r-2",
          templateData: {
            reservationId: "r-2",
            slotName: SLOT_2,
            area: AREA_2,
            startTime: expectedStart(START_2),
          },
        },
      },
    ]);
    expect(
      Object.keys(mock.emailCalls[0].options.templateData as Record<string, unknown>).sort(),
    ).toEqual(["area", "reservationId", "slotName", "startTime"]);

    expect(mock.notifications).toEqual([
      {
        user_id: "drv-1",
        type: "arrival_reminder",
        title: "Your parking starts soon",
        body: `Your booking at ${SLOT_1} starts at ${expectedStart(START_1)}. Show your entry pass when you arrive.`,
        link: "/reservations?r=r-1",
      },
      {
        user_id: "drv-2",
        type: "arrival_reminder",
        title: "Your parking starts soon",
        body: `Your booking at ${SLOT_2} starts at ${expectedStart(START_2)}. Show your entry pass when you arrive.`,
        link: "/reservations?r=r-2",
      },
    ]);
    for (const notification of mock.notifications) {
      expect(Object.keys(notification).sort()).toEqual(["body", "link", "title", "type", "user_id"]);
    }

    // No token, recipient, reservation/driver id, slot name or body text in the response.
    for (const secret of [
      TOKEN,
      EMAIL_1,
      EMAIL_2,
      "r-1",
      "r-2",
      "drv-1",
      "drv-2",
      SLOT_1,
      SLOT_2,
      "entry pass",
    ]) {
      expect(raw).not.toContain(secret);
    }
    // Success logs nothing; either way, no PII in any console output.
    const logs = loggedText();
    for (const secret of [
      TOKEN,
      EMAIL_1,
      EMAIL_2,
      "r-1",
      "r-2",
      "drv-1",
      "drv-2",
      SLOT_1,
      SLOT_2,
    ]) {
      expect(logs).not.toContain(secret);
    }
  });

  it("keeps the claim when sendTemplateEmail fails, logs only a fixed reason, and still notifies in-app", async () => {
    mock.claimRows = [row()];
    mock.emailsByDriver = { "drv-1": EMAIL_1 };
    mock.emailResult = { sent: false, reason: "provider_error" };

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, claimed: 1, sent: 0, failed: 1 });

    // Claimed exactly once; nothing clears or re-claims the row.
    expect(mock.rpcCalls.map((call) => call.fn)).toEqual([
      "verify_internal_token",
      "claim_due_reminders",
    ]);
    expect(mock.emailCalls).toHaveLength(1);
    expect(mock.emailCalls[0].options.idempotencyKey).toBe("arrival-reminder-r-1");
    expect(mock.notifications).toHaveLength(1);
    expect(mock.notifications[0]).toMatchObject({
      user_id: "drv-1",
      type: "arrival_reminder",
      link: "/reservations?r=r-1",
    });

    const logs = loggedText();
    expect(logs).toContain("[reminders] email not sent reason=provider_error");
    for (const secret of [TOKEN, EMAIL_1, "r-1", "drv-1", SLOT_1, AREA_1]) {
      expect(logs).not.toContain(secret);
    }
    expect(JSON.stringify(body)).not.toContain(EMAIL_1);
  });

  it("counts a missing driver email as failed, logs no_email, and still notifies in-app", async () => {
    mock.claimRows = [row()];
    mock.emailsByDriver = {};

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, claimed: 1, sent: 0, failed: 1 });
    expect(mock.getUserCalls).toEqual(["drv-1"]);
    expect(mock.emailCalls).toHaveLength(0);
    expect(mock.notifications).toHaveLength(1);

    const logs = loggedText();
    expect(logs).toContain("[reminders] email not sent reason=no_email");
    for (const secret of [TOKEN, EMAIL_1, "r-1", "drv-1", SLOT_1]) {
      expect(logs).not.toContain(secret);
    }
  });

  it("counts a thrown email error as failed without leaking the error message or PII", async () => {
    mock.claimRows = [row()];
    mock.emailsByDriver = { "drv-1": EMAIL_1 };
    mock.emailThrows = true;
    mock.emailThrowMessage = `boom token=${TOKEN} to=${EMAIL_1} res=r-1`;

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, claimed: 1, sent: 0, failed: 1 });
    expect(mock.notifications).toHaveLength(1);

    const logs = loggedText();
    expect(logs).toContain("[reminders] email not sent reason=unexpected");
    for (const secret of [TOKEN, EMAIL_1, "r-1", "boom", "res=r-1"]) {
      expect(logs).not.toContain(secret);
    }
  });

  it("keeps the email count when the in-app notification insert fails", async () => {
    mock.claimRows = [row()];
    mock.emailsByDriver = { "drv-1": EMAIL_1 };
    mock.notificationError = { message: "insert failed for r-1" };

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, claimed: 1, sent: 1, failed: 0 });
    expect(mock.emailCalls).toHaveLength(1);

    const logs = loggedText();
    expect(logs).toContain("[reminders] notification not saved reason=db_error");
    for (const secret of [TOKEN, EMAIL_1, "r-1", "insert failed"]) {
      expect(logs).not.toContain(secret);
    }
  });

  it("returns 500 claim_failed without notifying when the claim RPC errors", async () => {
    mock.claimError = { message: `db down ${TOKEN} for r-1` };

    const res = await postReminders(authHeaders());

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "claim_failed" });
    expect(mock.emailCalls).toHaveLength(0);
    expect(mock.notifications).toHaveLength(0);

    const logs = loggedText();
    expect(logs).toContain("[reminders] claim failed reason=db_error");
    for (const secret of [TOKEN, "db down", "r-1"]) {
      expect(logs).not.toContain(secret);
    }
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });
});
