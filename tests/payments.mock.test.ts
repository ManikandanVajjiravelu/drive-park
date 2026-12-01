/**
 * Payment server logic with the database and Razorpay mocked (always runs; no network, no DB).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { calculatePrice } from "@/lib/pricing";

type Op = { m: string; a: unknown[] };
type Call = { table: string; ops: Op[] };
const calls: Call[] = [];
let resolver: (c: Call) => unknown = () => ({ data: null, error: null });

/** The proxy answers every method name, so any chain call returns another chain. */
type Chain = { args: (a: unknown) => Chain } & Record<string, (...a: unknown[]) => Chain>;

function chain(table: string): Chain {
  const c: Call = { table, ops: [] };
  calls.push(c);
  const p: Record<string, unknown> = new Proxy({}, {
    get(_t, m: string) {
      if (m === "then") return (ok: (v: unknown) => void, bad: (e: unknown) => void) => Promise.resolve(resolver(c)).then(ok, bad);
      return (...a: unknown[]) => { c.ops.push({ m, a }); return p; };
    },
  });
  return p as Chain;
}
const fakeDb = {
  from: (t: string) => chain(t),
  rpc: (name: string, args: unknown) => chain(`rpc:${name}`).args(args),
};
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeDb }));

const has = (c: Call, m: string) => c.ops.some((o) => o.m === m);
const arg = (c: Call, m: string) => c.ops.find((o) => o.m === m)?.a[0] as Record<string, unknown>;

beforeEach(() => {
  calls.length = 0;
  process.env.RAZORPAY_KEY_ID = "rzp_test_x";
  process.env.RAZORPAY_KEY_SECRET = "secret";
  delete process.env.RAZORPAY_REFUNDS_ENABLED;
});

describe("processRefund", () => {
  it("a Razorpay failure leaves the refund queued for retry with backoff", async () => {
    resolver = (c) => {
      if (c.table === "refunds" && has(c, "maybeSingle"))
        return { data: { id: "rf1", payment_id: "p1", reservation_id: "r1", amount_paise: 5000, reason: "t", idempotency_key: "cancel:r1:p1", attempts: 0 }, error: null };
      if (c.table === "payments" && has(c, "single")) return { data: { razorpay_payment_id: "pay_1" }, error: null };
      return { data: [], error: null };
    };
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("timeout")) as never;
    const { processRefund } = await import("@/lib/payments.server");
    await processRefund("rf1");
    const updates = calls.filter((c) => c.table === "refunds" && has(c, "update")).map((c) => arg(c, "update"));
    expect(updates.at(-1)).toMatchObject({ status: "queued", attempts: 1, last_error: "timeout" });
    expect(updates.some((u) => u.status === "processed")).toBe(false);
  });

  it("does nothing (stays queued) when refunds are switched off", async () => {
    process.env.RAZORPAY_REFUNDS_ENABLED = "false";
    const { processRefund } = await import("@/lib/payments.server");
    await processRefund("rf1");
    expect(calls).toHaveLength(0);
  });
});

describe("razorpay webhook", () => {
  const post = async (body: string, sig: string, eventId = "evt_1") => {
    const { Route } = await import("@/routes/api/public/razorpay-webhook");
    const h = (Route.options.server as { handlers: { POST: (a: { request: Request }) => Promise<Response> } }).handlers.POST;
    return h({ request: new Request("http://x/api/public/razorpay-webhook", {
      method: "POST", body, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": eventId },
    }) });
  };
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: "order_1", status: "captured", amount: 100 } } } });

  it("rejects a bad signature", async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";
    expect((await post(body, "bad")).status).toBe(401);
  });

  it("drops a replayed event without touching payments", async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec";
    resolver = (c) => (c.table === "webhook_events" ? { data: null, error: { code: "23505", message: "duplicate key" } } : { data: null, error: null });
    const sig = createHmac("sha256", "whsec").update(body).digest("hex");
    const res = await post(body, sig);
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.table === "payments")).toBe(false);
  });
});

describe("extendBooking settlement guard", () => {
  const H = 3600e3;
  const startMs = Date.now() + 2 * H;
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(startMs + 12 * H).toISOString();

  /** v1 booking on a zero-rate slot: the legacy rule prices a 1h extension at 0 (a free extension). */
  const freeRow = (over: Record<string, unknown> = {}) => ({
    id: "r1",
    driver_id: "u1",
    slot_id: "s1",
    status: "active",
    start_time: startIso,
    end_time: endIso,
    created_at: startIso,
    total_price: 0,
    grand_total: 0,
    subtotal_amount: 0,
    gst_amount: 0,
    rate_type: "hourly",
    price_breakdown: null,
    payment_expires_at: null,
    extended_minutes: 0,
    pending_extension: null,
    ...over,
  });

  /** v2 breakdown (same helper shape as pricing.test.ts): extensionCost() prices the extra hour. */
  const pricedRow = (over: Record<string, unknown> = {}) => {
    const pb = calculatePrice({
      baseRate: 40,
      occupiedSlots: 1,
      totalSlots: 2,
      startTime: new Date(startMs),
      durationHours: 12,
    });
    return freeRow({
      total_price: pb.grandTotal,
      grand_total: pb.grandTotal,
      price_breakdown: pb,
      ...over,
    });
  };

  const mockFor = (row: unknown, balance: number, refunds: unknown[] = []) => {
    resolver = (c) => {
      switch (c.table) {
        case "rpc:rl_hit":
          return { data: true, error: null };
        case "rpc:reservation_balance":
          return { data: balance, error: null };
        case "slot_availability":
          return { data: [], error: null };
        case "slots":
          return { data: { hourly_rate: 0, daily_rate: 0, monthly_rate: 0 }, error: null };
        case "refunds":
          return { data: refunds, error: null };
        case "rpc:set_pending_extension":
          return { data: true, error: null };
        case "reservations":
          if (has(c, "maybeSingle")) return { data: row, error: null };
          if (has(c, "update")) return { data: [{ id: "r1" }], error: null };
          return { count: 0, data: null, error: null };
        default:
          return { data: null, error: null };
      }
    };
  };

  const updates = () => calls.filter((c) => c.table === "reservations" && has(c, "update"));
  const pendingWrites = () => calls.filter((c) => c.table === "rpc:set_pending_extension");
  const refundLookups = () => calls.filter((c) => c.table === "refunds");

  /** The value side of an .in(column, values) call: arg() only returns the column name. */
  const inValues = (c: Call) => c.ops.find((o) => o.m === "in")?.a[1];

  it("moves the end time at once for a settled booking whose extension is free", async () => {
    mockFor(freeRow(), 0);
    const { extendBooking } = await import("@/lib/bookings.server");
    const res = await extendBooking("u1", "r1", 60);

    expect(res.needsPayment).toBe(false);
    expect(res.extraCost).toBe(0);
    expect(res.endTime).toBe(new Date(startMs + 13 * H).toISOString());
    expect(refundLookups()).toHaveLength(0);
    expect(pendingWrites()).toHaveLength(0);
    expect(updates()).toHaveLength(1);
    // The write only wins on a still-extendable booking, and reads back what it won.
    expect(inValues(updates()[0])).toEqual(["active", "upcoming"]);
    expect(has(updates()[0], "select")).toBe(true);
  });

  it("takes the payment first when the extension costs money", async () => {
    mockFor(pricedRow(), 0);
    const { extendBooking } = await import("@/lib/bookings.server");
    const res = await extendBooking("u1", "r1", 60);

    expect(res.needsPayment).toBe(true);
    expect(res.extraCost).toBeGreaterThan(0);
    expect(updates()).toHaveLength(0);
    expect(refundLookups()).toHaveLength(0);
    expect(pendingWrites()).toHaveLength(1);
    const ext = arg(pendingWrites()[0], "args") as {
      _id: string;
      _ext: { minutes: number; extra: number; expires_at: string };
    };
    expect(ext._id).toBe("r1");
    expect(ext._ext.minutes).toBe(60);
    expect(ext._ext.extra).toBe(res.extraCost);
    // The payment window is the shared hold window (REFUND_CONFIG.holdMinutes = 15).
    const ttl = new Date(ext._ext.expires_at).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(14 * 60e3);
    expect(ttl).toBeLessThan(15 * 60e3 + 5e3);
  });

  it("refuses to extend a booking that still owes money, and says how much", async () => {
    mockFor(freeRow(), -20000);
    const { extendBooking, BookingError } = await import("@/lib/bookings.server");
    const err = await extendBooking("u1", "r1", 60).catch((e) => e);

    expect(err).toBeInstanceOf(BookingError);
    expect(err.status).toBe(409);
    expect(err.message).toBe(
      "This booking has an outstanding balance of ₹200. Settle it before extending.",
    );
    expect(refundLookups()).toHaveLength(1);
    expect(inValues(refundLookups()[0])).toEqual(["queued", "pending"]);
    expect(has(refundLookups()[0], "limit")).toBe(true);
    expect(updates()).toHaveLength(0);
    expect(pendingWrites()).toHaveLength(0);
  });

  it("lets a balance inside the minimum-refund tolerance through", async () => {
    mockFor(freeRow(), -50);
    const { extendBooking } = await import("@/lib/bookings.server");
    const res = await extendBooking("u1", "r1", 60);

    expect(res.needsPayment).toBe(false);
    expect(refundLookups()).toHaveLength(0);
    expect(updates()).toHaveLength(1);
  });

  it("refuses a second free extension while one is already waiting for payment", async () => {
    const live = {
      minutes: 30,
      new_end: new Date(startMs + 12.5 * H).toISOString(),
      extra: 0,
      expires_at: new Date(Date.now() + 10 * 60e3).toISOString(),
    };
    mockFor(freeRow({ pending_extension: live }), 0);
    const { extendBooking } = await import("@/lib/bookings.server");
    const err = await extendBooking("u1", "r1", 60).catch((e) => e);

    expect(err.status).toBe(409);
    expect(err.message).toBe("An extension is already waiting for payment on this booking");
    expect(updates()).toHaveLength(0);
    expect(pendingWrites()).toHaveLength(0);
  });

  it("reports an in-progress adjustment instead of charging again", async () => {
    mockFor(freeRow(), -20000, [{ id: "rf1" }]);
    const { extendBooking } = await import("@/lib/bookings.server");
    const err = await extendBooking("u1", "r1", 60).catch((e) => e);

    expect(err.status).toBe(409);
    expect(err.message).toBe("This booking has an adjustment in progress. Try again shortly.");
    expect(updates()).toHaveLength(0);
    expect(pendingWrites()).toHaveLength(0);
  });

  it("fails quietly when the booking stopped being extendable during the request", async () => {
    mockFor(freeRow(), 0);
    const base = resolver;
    resolver = (c) =>
      c.table === "reservations" && has(c, "update") ? { data: [], error: null } : base(c);
    const { extendBooking } = await import("@/lib/bookings.server");
    const err = await extendBooking("u1", "r1", 60).catch((e) => e);

    expect(err.status).toBe(409);
    expect(err.message).toBe("This booking can no longer be extended");
  });
});
