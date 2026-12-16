import { beforeEach, describe, expect, it } from "vitest";
import {
  PUBLIC_SLOT_FIELDS,
  PUBLIC_SLOTS_MAX_ROWS,
  PUBLIC_SLOTS_RADIUS_KM,
  boundingBoxFor,
  type PublicSlotRow,
} from "../src/lib/public-slots";
import { clearPublicSlotsCache, listPublicSlots } from "../src/lib/public-slots.server";

type Op = { m: string; a: unknown[] };

let calls: Op[][];
let rows: PublicSlotRow[];
let error: unknown;

/** Same fake chain idea as payments.mock.test.ts: every method returns a thenable chain. */
function chain(ops: Op[]): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          return (ok: (v: unknown) => void, bad: (e: unknown) => void) =>
            Promise.resolve({ data: rows, error }).then(ok, bad);
        }
        return (...args: unknown[]) => {
          ops.push({ m: prop, a: args });
          return proxy;
        };
      },
    },
  );
  return proxy;
}

const db = {
  from: (_table: string) => {
    const ops: Op[] = [];
    calls.push(ops);
    return chain(ops);
  },
};

const row = (id: string, lat: number, lng: number): PublicSlotRow => ({
  id,
  name: id,
  approx_area: "Area",
  public_lat: lat,
  public_lng: lng,
  hourly_rate: 40,
  daily_rate: 300,
  monthly_rate: 4000,
  rating: 4,
  covered: true,
  cctv: false,
  disabled_access: false,
  slot_type: "car",
  approval_status: "approved",
  archived: false,
  is_available: true,
});

const allOps = () => calls.flat();

beforeEach(() => {
  calls = [];
  rows = [];
  error = null;
  clearPublicSlotsCache();
});

describe("listPublicSlots query", () => {
  it("filters visibility in the database and uses the no-location ordering", async () => {
    rows = [row("a", 13, 80), row("b", 13.01, 80)];
    const result = await listPublicSlots(db, { limit: 1 });

    const ops = allOps();
    expect(ops).toContainEqual({ m: "eq", a: ["approval_status", "approved"] });
    expect(ops).toContainEqual({ m: "eq", a: ["archived", false] });
    expect(ops).toContainEqual({ m: "eq", a: ["is_available", true] });
    expect(ops).toContainEqual({ m: "not", a: ["public_lat", "is", null] });
    expect(ops).toContainEqual({ m: "not", a: ["public_lng", "is", null] });
    expect(ops).toContainEqual({ m: "not", a: ["slot_type", "is", null] });

    const orders = ops.filter((o) => o.m === "order");
    expect(orders[0].a[0]).toBe("rating");
    expect(orders[1].a[0]).toBe("id");
    expect(ops).toContainEqual({ m: "limit", a: [1] });
    expect(ops.some((o) => o.m === "range")).toBe(false);
    expect(result.map((s) => s.id)).toEqual(["a"]);
  });

  it("filters by bounding box, caps rows and ranks by distance", async () => {
    const near = row("near", 13.001, 80);
    const mid = row("mid", 13.01, 80);
    const far = row("far", 13.5, 80);
    rows = [far, mid, near];

    const result = await listPublicSlots(db, { lat: 13, lng: 80, limit: 10 });

    const ops = allOps();
    const box = boundingBoxFor(13, 80, PUBLIC_SLOTS_RADIUS_KM);
    expect(ops).toContainEqual({ m: "gte", a: ["public_lat", box.minLat] });
    expect(ops).toContainEqual({ m: "lte", a: ["public_lat", box.maxLat] });
    expect(ops).toContainEqual({ m: "gte", a: ["public_lng", box.minLng] });
    expect(ops).toContainEqual({ m: "lte", a: ["public_lng", box.maxLng] });
    expect(ops).toContainEqual({ m: "range", a: [0, PUBLIC_SLOTS_MAX_ROWS - 1] });
    expect(ops).toContainEqual({ m: "order", a: ["id"] });
    expect(result.map((s) => s.id)).toEqual(["near", "mid"]);
  });

  it("returns only the public allow-listed keys", async () => {
    rows = [row("a", 13, 80)];
    const [slot] = await listPublicSlots(db, { lat: 13, lng: 80, limit: 10 });
    expect(Object.keys(slot).sort()).toEqual([...PUBLIC_SLOT_FIELDS].sort());
  });

  it("throws when the database reports an error", async () => {
    error = new Error("db down");
    await expect(listPublicSlots(db, { limit: 10 })).rejects.toThrow("db down");
  });
});

describe("listPublicSlots cache", () => {
  it("serves repeated requests from the cache for 60 seconds", async () => {
    rows = [row("a", 13, 80)];
    const t0 = 1_000_000;

    await listPublicSlots(db, { lat: 13.0001, lng: 80.0002, limit: 10, now: t0 });
    expect(calls.length).toBe(1);
    // Same rounded bucket, within TTL -> no second DB call.
    await listPublicSlots(db, { lat: 13.0004, lng: 80.0001, limit: 10, now: t0 + 1_000 });
    expect(calls.length).toBe(1);
    // Different bucket -> new call.
    await listPublicSlots(db, { lat: 13.02, lng: 80, limit: 10, now: t0 + 2_000 });
    expect(calls.length).toBe(2);
    // Expired -> new call.
    await listPublicSlots(db, { lat: 13.0001, lng: 80.0002, limit: 10, now: t0 + 61_000 });
    expect(calls.length).toBe(3);
  });

  it("caches the no-location query by limit", async () => {
    rows = [row("a", 13, 80)];
    await listPublicSlots(db, { limit: 5, now: 0 });
    await listPublicSlots(db, { limit: 5, now: 1 });
    expect(calls.length).toBe(1);
    await listPublicSlots(db, { limit: 6, now: 2 });
    expect(calls.length).toBe(2);
  });
});
