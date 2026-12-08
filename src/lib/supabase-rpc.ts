import type { SupabaseClient } from "@supabase/supabase-js";

export type RpcResult = { data: unknown; error: { message: string } | null };

type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;

/**
 * Call a Postgres function through a Supabase client whose generated types predate it.
 *
 * The receiver must be bound. `SupabaseClient#rpc` forwards to `this.rest.rpc(...)`, so
 * handing the method around unbound makes `this` undefined and throws
 * "Cannot read properties of undefined (reading 'rest')" before the request is ever made.
 */
export function callRpc(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<RpcResult> {
  const rpc = client.rpc.bind(client) as unknown as UntypedRpc;
  return rpc(fn, args);
}
