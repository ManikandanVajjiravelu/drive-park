import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));

// The mock deliberately has no `getUser`: if anything reintroduces it, these tests fail
// with a TypeError instead of quietly going back to the network.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession } },
}));

import { supabase } from "@/integrations/supabase/client";
import { currentUser, shellState } from "../src/lib/session";

const user = { id: "user-1", email: "driver@example.com" };

describe("currentUser", () => {
  beforeEach(() => getSession.mockReset());

  it("returns the user held in the session", async () => {
    getSession.mockResolvedValue({ data: { session: { user } }, error: null });
    await expect(currentUser()).resolves.toEqual(user);
  });

  it("returns null when there is no session", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(currentUser()).resolves.toBeNull();
  });

  it("returns null when the session could not be read", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: new Error("storage blocked") });
    await expect(currentUser()).resolves.toBeNull();
  });

  it("never calls getUser", async () => {
    getSession.mockResolvedValue({ data: { session: { user } }, error: null });
    await currentUser();
    expect((supabase.auth as { getUser?: unknown }).getUser).toBeUndefined();
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});

describe("shellState", () => {
  it("is loading only while the profile query is pending", () => {
    expect(shellState({ isPending: true, isError: false, hasProfile: false })).toBe("loading");
    expect(shellState({ isPending: true, isError: false, hasProfile: true })).toBe("loading");
  });

  it("is session-lost when the query resolves without a profile — not loading", () => {
    expect(shellState({ isPending: false, isError: false, hasProfile: false })).toBe("session-lost");
  });

  it("is session-lost when the query failed", () => {
    expect(shellState({ isPending: false, isError: true, hasProfile: false })).toBe("session-lost");
  });

  it("is ready only with a settled, present profile", () => {
    expect(shellState({ isPending: false, isError: false, hasProfile: true })).toBe("ready");
  });
});
