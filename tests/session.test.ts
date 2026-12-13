import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession, setUnauthorizedHandler } = vi.hoisted(() => ({
  getSession: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
}));

// The mock deliberately has no `getUser`: if anything reintroduces it, these tests fail
// with a TypeError instead of quietly going back to the network.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession } },
  setUnauthorizedHandler,
}));

import { supabase } from "@/integrations/supabase/client";
import {
  currentUser,
  diagnoseSession,
  sessionCookiePresent,
  shellState,
} from "../src/lib/session";
import { serializeCookie } from "../src/lib/cookies";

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

describe("sessionCookiePresent", () => {
  it("finds the session cookie among others", () => {
    expect(sessionCookiePresent("theme=dark; sb-abcdefgh-auth-token=base64-eyJhIjoxfQ==; x=1")).toBe(
      true,
    );
  });

  it("finds the cookie at the start of the header", () => {
    expect(sessionCookiePresent("sb-abcdefgh-auth-token=value")).toBe(true);
  });

  it("finds a chunked session cookie", () => {
    expect(sessionCookiePresent("sb-abcdefgh-auth-token.0=part-one; sb-abcdefgh-auth-token.1=part-two")).toBe(
      true,
    );
  });

  it("is false when there is no cookie header", () => {
    expect(sessionCookiePresent("")).toBe(false);
    expect(sessionCookiePresent(null)).toBe(false);
    expect(sessionCookiePresent(undefined)).toBe(false);
  });

  it("is false for a decoy whose name only starts the same way", () => {
    expect(sessionCookiePresent("sb-abcdefgh-auth-token-x=1")).toBe(false);
    expect(sessionCookiePresent("theme=dark; xsb-abcdefgh-auth-token=1")).toBe(false);
  });
});

describe("serializeCookie", () => {
  it("writes the attributes the session cookie needs", () => {
    expect(
      serializeCookie("sb-abcdefgh-auth-token", "base64-abc", {
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "lax",
      }),
    ).toBe("sb-abcdefgh-auth-token=base64-abc; Path=/; HttpOnly; Secure; SameSite=Lax");
  });

  it("leaves the value untouched so it is not double-encoded", () => {
    expect(serializeCookie("k", "base64-eyJhIjoxfQ==")).toBe("k=base64-eyJhIjoxfQ==; Path=/");
  });

  it("defaults the path and omits unset attributes", () => {
    expect(serializeCookie("k", "v", { maxAge: null as unknown as number })).toBe("k=v; Path=/");
  });

  it("includes Max-Age, Expires and Domain when given", () => {
    const expires = new Date("2030-01-01T00:00:00.000Z");
    expect(serializeCookie("k", "v", { maxAge: 3600, expires, domain: "usop.in" })).toBe(
      "k=v; Path=/; Domain=usop.in; Max-Age=3600; Expires=Tue, 01 Jan 2030 00:00:00 GMT",
    );
  });
});

describe("diagnoseSession", () => {
  it("reports no-session when there is neither a cookie nor a session", () => {
    expect(
      diagnoseSession({ hasDocument: true, hasCookie: false, hasSession: false }),
    ).toBe("no-session");
  });

  it("reports cookie-unreadable when the cookie exists but no session came back", () => {
    expect(
      diagnoseSession({ hasDocument: true, hasCookie: true, hasSession: false }),
    ).toBe("cookie-unreadable");
  });

  it("reports token-rejected for the limbo state: cookie, session, and a 401", () => {
    expect(
      diagnoseSession({ hasDocument: true, hasCookie: true, hasSession: true, restStatus: 401 }),
    ).toBe("token-rejected");
  });

  it("reports ok when the session is present and nothing was rejected", () => {
    expect(diagnoseSession({ hasDocument: true, hasCookie: true, hasSession: true })).toBe("ok");
    expect(
      diagnoseSession({ hasDocument: true, hasCookie: true, hasSession: true, restStatus: 200 }),
    ).toBe("ok");
  });

  it("does not blame the cookie on the server, where there is no document", () => {
    expect(
      diagnoseSession({ hasDocument: false, hasCookie: false, hasSession: false }),
    ).toBe("no-session");
    expect(diagnoseSession({ hasDocument: false, hasCookie: false, hasSession: true })).toBe("ok");
  });

  it("only calls it token-rejected for 401, not for other failures", () => {
    for (const restStatus of [403, 404, 500, null]) {
      expect(
        diagnoseSession({ hasDocument: true, hasCookie: true, hasSession: true, restStatus }),
      ).toBe("ok");
    }
  });
});
