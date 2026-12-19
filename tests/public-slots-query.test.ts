import { beforeEach, describe, expect, it } from "vitest";
import {
  PUBLIC_SLOT_LOOKUP_COLUMNS,
  PUBLIC_SLOT_RESPONSE_FIELDS,
  PUBLIC_SLOTS_MAX_ROWS,
  PUBLIC_SLOTS_RADIUS_KM,
  boundingBoxFor,
  type PublicSlotRow,
} from "../src/lib/public-slots";
import { clearPublicSlotsCache, listPublicSlots } from "../src/lib/public-slots.server";

type Op = { m: string; a: unknown[] };
type RpcCall = { fn: string; args: Record<string, unknown> };

let calls: Op[][];
let rpcCalls: RpcCall[];
let rows: PublicSlotRow[];
let error: unknown;
let verifiedOwners: Record<string, boolean>;
let rpcResponse: (owner: string) => PromiseLike<{ data: unknown; error?: unknown }>;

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
  rpc: (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return rpcResponse(String(args._owner));
  },
};

const row = (
  id: string,
  lat: number,
  lng: number,
  ownerId: string | null = "owner-a",
): PublicSlotRow => ({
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
  owner_id: ownerId,
});

const allOps = () => calls.flat();

beforeEach(() => {
  calls = [];
  rpcCalls = [];
  rows = [];
  error = null;
  verifiedOwners = {};
  rpcResponse = (owner) => Promise.resolve({ data: verifiedOwners[owner] ?? false, error: null });
  clearPublicSlotsCache();
});

describe("listPublicSlots query", () => {
  it("filters visibility in the database and uses the no-location ordering", async () => {
    rows = [row("a", 13, 80), row("b", 13.01, 80)];
    const result = await listPublicSlots(db, { limit: 1 });

    const ops = allOps();
    // The server select is the lookup select: public + filter columns + owner_id.
    expect(ops).toContainEqual({ m: "select", a: [PUBLIC_SLOT_LOOKUP_COLUMNS] });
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
    // All three rows belong to the same owner: one verification lookup for the request.
    expect(rpcCalls).toHaveLength(1);
  });

  it("returns only the public allow-listed keys, plus verifiedHost", async () => {
    rows = [row("a", 13, 80)];
    verifiedOwners = { "owner-a": true };
    const [slot] = await listPublicSlots(db, { lat: 13, lng: 80, limit: 10 });
    expect(Object.keys(slot).sort()).toEqual([...PUBLIC_SLOT_RESPONSE_FIELDS].sort());
    expect(Object.keys(slot)).toHaveLength(14);
    expect(slot.verifiedHost).toBe(true);
    expect(JSON.stringify(slot)).not.toContain("owner_id");
    expect(JSON.stringify(slot)).not.toContain("owner-a");
  });

  it("throws when the database reports an error", async () => {
    error = new Error("db down");
    await expect(listPublicSlots(db, { limit: 10 })).rejects.toThrow("db down");
  });
});

describe("listPublicSlots verifiedHost", () => {
  it("is true when the owner's latest documents are both approved (RPC true)", async () => {
    rows = [row("a", 13, 80, "owner-approved")];
    verifiedOwners = { "owner-approved": true };

    const [slot] = await listPublicSlots(db, { limit: 10 });

    expect(slot.verifiedHost).toBe(true);
    expect(rpcCalls).toEqual([
      { fn: "owner_documents_approved", args: { _owner: "owner-approved" } },
    ]);
  });

  it("is false for missing, pending or rejected documents (RPC false)", async () => {
    rows = [row("a", 13, 80, "owner-none"), row("b", 13.01, 80, "owner-pending")];
    verifiedOwners = { "owner-none": false, "owner-pending": false };

    const result = await listPublicSlots(db, { limit: 10 });

    expect(result.map((s) => s.verifiedHost)).toEqual([false, false]);
  });

  it("fails closed on an RPC error and still returns the slots", async () => {
    rows = [row("a", 13, 80, "owner-a")];
    rpcResponse = () => Promise.resolve({ data: true, error: { message: "rpc failed" } });

    const [slot] = await listPublicSlots(db, { limit: 10 });

    expect(slot.id).toBe("a");
    expect(slot.verifiedHost).toBe(false);
  });

  it("fails closed when the RPC rejects", async () => {
    rows = [row("a", 13, 80, "owner-a")];
    rpcResponse = () => Promise.reject(new Error("rpc down"));

    const [slot] = await listPublicSlots(db, { limit: 10 });

    expect(slot.verifiedHost).toBe(false);
  });

  it("fails closed on unexpected RPC data (unknown means false)", async () => {
    rows = [row("a", 13, 80, "owner-a")];
    for (const data of ["true", "1", 1, null, undefined, {}, []]) {
      clearPublicSlotsCache();
      rpcResponse = () => Promise.resolve({ data, error: null });
      const [slot] = await listPublicSlots(db, { limit: 10 });
      expect(slot.verifiedHost).toBe(false);
    }
  });

  it("fails closed when the database handle has no rpc", async () => {
    rows = [row("a", 13, 80, "owner-a")];
    const noRpcDb = {
      from: (table: string) => db.from(table),
    };

    const [slot] = await listPublicSlots(noRpcDb, { limit: 10 });

    expect(slot.verifiedHost).toBe(false);
  });

  it("does not call the RPC for a row without a usable owner id", async () => {
    rows = [
      row("a", 13, 80, null),
      row("b", 13.01, 80, ""),
      row("c", 13.02, 80, " "),
    ];

    const result = await listPublicSlots(db, { limit: 10 });

    expect(result.map((s) => s.verifiedHost)).toEqual([false, false, false]);
    expect(rpcCalls).toHaveLength(0);
  });

  it("resolves verification once per distinct owner in one request", async () => {
    rows = [
      row("a1", 13, 80, "owner-a"),
      row("a2", 13.01, 80, "owner-a"),
      row("b", 13.02, 80, "owner-b"),
    ];
    verifiedOwners = { "owner-a": true, "owner-b": false };

    const result = await listPublicSlots(db, { limit: 10 });

    expect(result.map((s) => s.verifiedHost)).toEqual([true, true, false]);
    expect(rpcCalls.map((c) => c.args._owner)).toEqual(["owner-a", "owner-b"]);
  });
});

describe("listPublicSlots cache", () => {
  it("serves repeated requests from the cache for 60 seconds", async () => {
    rows = [row("a", 13, 80, "owner-a")];
    verifiedOwners = { "owner-a": true };
    const t0 = 1_000_000;

    const first = await listPublicSlots(db, { lat: 13.0001, lng: 80.0002, limit: 10, now: t0 });
    expect(first[0].verifiedHost).toBe(true);
    expect(calls.length).toBe(1);
    expect(rpcCalls.length).toBe(1);
    // Same rounded bucket, within TTL -> no second DB call and no second verification lookup.
    const second = await listPublicSlots(db, { lat: 13.0004, lng: 80.0001, limit: 10, now: t0 + 1_000 });
    expect(calls.length).toBe(1);
    expect(rpcCalls.length).toBe(1);
    expect(second[0].verifiedHost).toBe(true);
    // Different bucket -> new call.
    await listPublicSlots(db, { lat: 13.02, lng: 80, limit: 10, now: t0 + 2_000 });
    expect(calls.length).toBe(2);
    expect(rpcCalls.length).toBe(2);
    // Expired -> new call.
    await listPublicSlots(db, { lat: 13.0001, lng: 80.0002, limit: 10, now: t0 + 61_000 });
    expect(calls.length).toBe(3);
    expect(rpcCalls.length).toBe(3);
  });

  it("caches the no-location query by limit", async () => {
    rows = [row("a", 13, 80)];
    await listPublicSlots(db, { limit: 5, now: 0 });
    await listPublicSlots(db, { limit: 5, now: 1 });
    expect(calls.length).toBe(1);
    expect(rpcCalls.length).toBe(1);
    await listPublicSlots(db, { limit: 6, now: 2 });
    expect(calls.length).toBe(2);
    expect(rpcCalls.length).toBe(2);
  });
});
