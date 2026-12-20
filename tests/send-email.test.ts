/**
 * Resend delivery for sendTemplateEmail, with fetch mocked (no network, no DB).
 *
 * The real registry and renderer are extended/mocked here only for edge cases (empty
 * subject, empty html, fixed recipient, throwing render); all other calls use the real
 * templates and the real @react-email/render implementation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMAIL_SEND_TIMEOUT_MS,
  sendTemplateEmail,
} from "../src/lib/email-templates/send-email";

const renderControl = vi.hoisted(() => ({
  override: null as null | ((element: unknown, options?: unknown) => Promise<string>),
}));

vi.mock("@react-email/render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@react-email/render")>();
  return {
    ...actual,
    render: (
      element: Parameters<typeof actual.render>[0],
      options?: Parameters<typeof actual.render>[1],
    ) => {
      if (renderControl.override) return renderControl.override(element, options);
      return actual.render(element, options);
    },
  };
});

vi.mock("../src/lib/email-templates/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/email-templates/registry")>();
  const blank = () => null;
  return {
    ...actual,
    TEMPLATES: {
      ...actual.TEMPLATES,
      "test-empty-subject": { component: blank, subject: "" },
      "test-fixed-to": {
        component: blank,
        subject: "Fixed recipient",
        to: "fixed-recipient@example.com",
      },
      "test-throws": {
        component: () => {
          throw new Error("render failed with SECRET_RENDER_MESSAGE");
        },
        subject: "Boom",
      },
    },
  };
});

const API_KEY = "re_test_secret_key_9f3c";
const RECIPIENT = "driver@example.com";
const SUBJECT = "Your Usop booking is confirmed";
const SLOT_MARKER = "SECRET_SLOT_MARKER_Anna Nagar";
const PROVIDER_BODY = "PROVIDER_BODY_SECRET_marker";
const RENDER_ERROR_MARKER = "SECRET_RENDER_MESSAGE";
const RESEND_URL = "https://api.resend.com/emails";

type ConsoleKey = "log" | "info" | "warn" | "error";
type ConsoleSpy = { mock: { calls: unknown[][] } };

let fetchMock: ReturnType<typeof vi.fn>;
let consoleSpies: Record<ConsoleKey, ConsoleSpy>;
const originalKey = process.env.RESEND_API_KEY;

const bookingData = () => ({
  slotName: SLOT_MARKER,
  area: "Anna Nagar West",
  startTime: "29 Jul 2026, 9:00 AM",
  endTime: "29 Jul 2026, 1:00 PM",
  total: "₹465.00",
});

/** Every console call made so far, flattened to text, for leak assertions. */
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

type SentRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, string>;
  signal: AbortSignal | undefined;
};

function sentRequest(index = 0): SentRequest {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return {
    url,
    method: String(init.method),
    headers: init.headers as Record<string, string>,
    body: JSON.parse(String(init.body)) as Record<string, string>,
    signal: init.signal ?? undefined,
  };
}

beforeEach(() => {
  delete process.env.RESEND_API_KEY;
  renderControl.override = null;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  consoleSpies = {
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    info: vi.spyOn(console, "info").mockImplementation(() => {}),
    warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  renderControl.override = null;
  if (originalKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalKey;
});

describe("sendTemplateEmail delivery", () => {
  it("sends the rendered template through Resend and reports sent", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockResolvedValue(new Response("RESEND_SUCCESS_BODY_SECRET", { status: 200 }));

    const result = await sendTemplateEmail("booking-confirmation", RECIPIENT, {
      idempotencyKey: "booking-confirmation-r1",
      templateData: bookingData(),
    });

    expect(result).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const req = sentRequest();
    expect(req.url).toBe(RESEND_URL);
    expect(req.method).toBe("POST");
    expect(req.headers).toEqual({
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": "booking-confirmation-r1",
    });
    // Exactly the approved body fields; no idempotencyKey and no extra fields.
    expect(Object.keys(req.body).sort()).toEqual(["from", "html", "subject", "text", "to"]);
    expect(req.body.from).toBe("Usop <noreply@usop.in>");
    expect(req.body.to).toBe(RECIPIENT);
    expect(req.body.subject).toBe(SUBJECT);
    expect(req.body.html).toContain(SLOT_MARKER);
    expect(req.body.html).toContain("Booking confirmed");
    expect(req.body.text).toContain(SLOT_MARKER);
    expect(req.body.html).not.toContain("RESEND_SUCCESS_BODY_SECRET");
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(loggedText()).not.toContain("RESEND_SUCCESS_BODY_SECRET");
  });

  it("forwards Idempotency-Key only when the caller passes a non-empty key", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await sendTemplateEmail("host-new-booking", RECIPIENT, {
      idempotencyKey: "host-booking-r1",
      templateData: bookingData(),
    });
    await sendTemplateEmail("host-new-booking", RECIPIENT, { templateData: bookingData() });
    await sendTemplateEmail("host-new-booking", RECIPIENT, {
      idempotencyKey: "   ",
      templateData: bookingData(),
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sentRequest(0).headers["Idempotency-Key"]).toBe("host-booking-r1");
    for (const index of [0, 1, 2]) {
      expect(sentRequest(index).body).not.toHaveProperty("idempotencyKey");
    }
    for (const index of [1, 2]) {
      expect("Idempotency-Key" in sentRequest(index).headers).toBe(false);
    }
  });

  it("includes reply_to only when replyTo is a non-empty string", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await sendTemplateEmail("booking-confirmation", RECIPIENT, {
      replyTo: " support@usop.in ",
      templateData: bookingData(),
    });
    await sendTemplateEmail("booking-confirmation", RECIPIENT, {
      replyTo: "   ",
      templateData: bookingData(),
    });

    expect(sentRequest(0).body.reply_to).toBe("support@usop.in");
    expect(Object.keys(sentRequest(0).body).sort()).toEqual([
      "from",
      "html",
      "reply_to",
      "subject",
      "text",
      "to",
    ]);
    expect(Object.keys(sentRequest(1).body).sort()).toEqual([
      "from",
      "html",
      "subject",
      "text",
      "to",
    ]);
  });

  it("reads and trims RESEND_API_KEY on each call", async () => {
    // The module is already imported; this proves the key is read inside the handler.
    const skipped = await sendTemplateEmail("booking-confirmation", RECIPIENT, {
      templateData: bookingData(),
    });
    expect(skipped).toEqual({ sent: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.RESEND_API_KEY = `  ${API_KEY}  `;
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    const sent = await sendTemplateEmail("booking-confirmation", RECIPIENT, {
      templateData: bookingData(),
    });
    expect(sent).toEqual({ sent: true });
    expect(sentRequest().headers.Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("returns not_configured without fetching when the key is missing or blank", async () => {
    for (const value of [undefined, "", "   "]) {
      if (value === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = value;
      const result = await sendTemplateEmail("booking-confirmation", RECIPIENT, {
        templateData: bookingData(),
      });
      expect(result).toEqual({ sent: false, reason: "not_configured" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    // The dev-only notice may name the template, never the recipient or body data.
    const logs = loggedText();
    expect(logs).toContain("booking-confirmation");
    expect(logs).not.toContain(RECIPIENT);
    expect(logs).not.toContain(SLOT_MARKER);
  });

  it("returns invalid_input without fetching when the recipient is empty", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    for (const to of ["", "   "]) {
      await expect(
        sendTemplateEmail("booking-confirmation", to, { templateData: bookingData() }),
      ).resolves.toEqual({ sent: false, reason: "invalid_input" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loggedText()).toContain("reason=invalid_input");
    expect(loggedText()).not.toContain(SLOT_MARKER);
  });

  it("returns invalid_input without fetching when the subject is empty", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    await expect(sendTemplateEmail("test-empty-subject", RECIPIENT)).resolves.toEqual({
      sent: false,
      reason: "invalid_input",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loggedText()).toContain("reason=invalid_input");
    expect(loggedText()).not.toContain(RECIPIENT);
  });

  it("returns invalid_input without fetching when the rendered html is empty", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    renderControl.override = async (_element, options) =>
      (options as { plainText?: boolean } | undefined)?.plainText ? "Plain text fallback" : "";
    await expect(
      sendTemplateEmail("booking-confirmation", RECIPIENT, { templateData: bookingData() }),
    ).resolves.toEqual({ sent: false, reason: "invalid_input" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loggedText()).toContain("reason=invalid_input");
  });

  it("returns invalid_input without fetching for an unknown template or a render failure", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    await expect(sendTemplateEmail("does-not-exist", RECIPIENT)).resolves.toEqual({
      sent: false,
      reason: "invalid_input",
    });
    await expect(sendTemplateEmail("test-throws", RECIPIENT)).resolves.toEqual({
      sent: false,
      reason: "invalid_input",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loggedText()).toContain("reason=invalid_input");
    expect(loggedText()).not.toContain(RECIPIENT);
    expect(loggedText()).not.toContain(RENDER_ERROR_MARKER);
  });

  it("lets a template's fixed recipient override the caller recipient", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    const result = await sendTemplateEmail("test-fixed-to", "", { templateData: {} });
    expect(result).toEqual({ sent: true });
    expect(sentRequest().body.to).toBe("fixed-recipient@example.com");
  });

  it.each([400, 422, 429])(
    "maps provider status %i to bad_request without throwing",
    async (status) => {
      process.env.RESEND_API_KEY = API_KEY;
      fetchMock.mockResolvedValue(new Response(PROVIDER_BODY, { status }));
      await expect(
        sendTemplateEmail("booking-confirmation", RECIPIENT, { templateData: bookingData() }),
      ).resolves.toEqual({ sent: false, reason: "bad_request" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(loggedText()).toContain("reason=bad_request");
      expect(loggedText()).toContain(`status=${status}`);
      expect(loggedText()).not.toContain(PROVIDER_BODY);
    },
  );

  it.each([500, 503])(
    "maps provider status %i to provider_error without throwing",
    async (status) => {
      process.env.RESEND_API_KEY = API_KEY;
      fetchMock.mockResolvedValue(new Response(PROVIDER_BODY, { status }));
      await expect(
        sendTemplateEmail("booking-confirmation", RECIPIENT, { templateData: bookingData() }),
      ).resolves.toEqual({ sent: false, reason: "provider_error" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(loggedText()).toContain("reason=provider_error");
      expect(loggedText()).toContain(`status=${status}`);
      expect(loggedText()).not.toContain(PROVIDER_BODY);
    },
  );

  it("maps an unexpected non-2xx status to provider_error", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockResolvedValue(new Response(null, { status: 302 }));
    await expect(
      sendTemplateEmail("booking-confirmation", RECIPIENT, { templateData: bookingData() }),
    ).resolves.toEqual({ sent: false, reason: "provider_error" });
    expect(loggedText()).toContain("reason=provider_error");
    expect(loggedText()).toContain("status=302");
  });

  it("maps a network failure to provider_error without leaking the error message", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockRejectedValue(
      new Error(`network failed ${API_KEY} ${RECIPIENT} ${SLOT_MARKER} SECRET_NETWORK_DETAIL`),
    );
    await expect(
      sendTemplateEmail("booking-confirmation", RECIPIENT, { templateData: bookingData() }),
    ).resolves.toEqual({ sent: false, reason: "provider_error" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(loggedText()).toContain("reason=provider_error");
    expect(loggedText()).not.toContain("SECRET_NETWORK_DETAIL");
    expect(loggedText()).not.toContain(RECIPIENT);
    expect(loggedText()).not.toContain(API_KEY);
  });

  it("returns timeout when Resend does not answer within EMAIL_SEND_TIMEOUT_MS", async () => {
    expect(EMAIL_SEND_TIMEOUT_MS).toBe(10_000);
    vi.useFakeTimers();
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }));
        });
      });
    });

    const promise = sendTemplateEmail("booking-confirmation", RECIPIENT, {
      templateData: bookingData(),
    });
    // Let the renderer finish so fetch is called and the 10 s timer is armed.
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(EMAIL_SEND_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toEqual({ sent: false, reason: "timeout" });
    expect(sentRequest().signal?.aborted).toBe(true);
    expect(loggedText()).toContain("reason=timeout");
    expect(loggedText()).not.toContain(RECIPIENT);
    expect(loggedText()).not.toContain(API_KEY);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never logs the API key, recipient, subject, template data, provider body or raw errors", async () => {
    process.env.RESEND_API_KEY = API_KEY;
    fetchMock
      .mockResolvedValueOnce(new Response("RESEND_SUCCESS_BODY_SECRET", { status: 200 }))
      .mockResolvedValueOnce(new Response(PROVIDER_BODY, { status: 400 }))
      .mockResolvedValueOnce(new Response(PROVIDER_BODY, { status: 500 }))
      .mockRejectedValueOnce(
        new Error(
          `raw failure ${API_KEY} ${RECIPIENT} ${SLOT_MARKER} ${PROVIDER_BODY} SECRET_NETWORK_DETAIL`,
        ),
      );

    const options = { templateData: bookingData() };
    await sendTemplateEmail("booking-confirmation", RECIPIENT, options); // success
    await sendTemplateEmail("booking-confirmation", RECIPIENT, options); // 400
    await sendTemplateEmail("booking-confirmation", RECIPIENT, options); // 500
    await sendTemplateEmail("booking-confirmation", RECIPIENT, options); // network error

    // Missing key: the dev-only notice must not name the recipient or template data.
    delete process.env.RESEND_API_KEY;
    await sendTemplateEmail("booking-confirmation", RECIPIENT, options);

    const logs = loggedText();
    expect(logs).toContain("[email] send failed");
    expect(logs).toContain("reason=bad_request");
    expect(logs).toContain("reason=provider_error");
    for (const secret of [
      API_KEY,
      RECIPIENT,
      SUBJECT,
      SLOT_MARKER,
      PROVIDER_BODY,
      "RESEND_SUCCESS_BODY_SECRET",
      "SECRET_NETWORK_DETAIL",
      "Booking confirmed",
      "<!DOCTYPE",
    ]) {
      expect(logs).not.toContain(secret);
    }
  });
});
