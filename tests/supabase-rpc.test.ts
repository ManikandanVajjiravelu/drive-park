import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callRpc, type RpcResult } from "../src/lib/supabase-rpc";

type RpcArgs = Record<string, unknown>;
type FakeClient = {
  rest: { rpc: (fn: string, args: RpcArgs) => Promise<RpcResult> };
  rpc(fn: string, args: RpcArgs): Promise<RpcResult>;
};

function fakeClient(): SupabaseClient {
  const client: FakeClient = {
    rest: {
      rpc: (fn, args) => Promise.resolve({ data: { fn, args }, error: null }),
    },
    // Mirrors SupabaseClient#rpc, which forwards to this.rest.
    rpc(fn, args) {
      return this.rest.rpc(fn, args);
    },
  };
  return client as unknown as SupabaseClient;
}

describe("callRpc", () => {
  it("keeps the client bound, so the call reaches the network layer", async () => {
    const result = await callRpc(fakeClient(), "hold_bay", { _slot_id: "slot-1" });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ fn: "hold_bay", args: { _slot_id: "slot-1" } });
  });

  it("documents the failure mode: a detached rpc loses this.rest", () => {
    const { rpc } = fakeClient();
    expect(() => rpc("hold_bay", {})).toThrow(/rest/);
  });
});
