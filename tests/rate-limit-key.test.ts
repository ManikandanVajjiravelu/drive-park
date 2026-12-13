import { describe, expect, it } from "vitest";
import { GUEST_UNKNOWN, callerRateLimitKey } from "../src/lib/rate-limit-key";

describe("callerRateLimitKey", () => {
  it("uses the user id ahead of both IP headers", () => {
    expect(
      callerRateLimitKey({
        userId: "u1",
        cfConnectingIp: "198.51.100.7",
        xForwardedFor: "203.0.113.9, 70.41.3.18",
      }),
    ).toBe("user:u1");
  });

  it("keeps one bucket for the same user across two different networks", () => {
    const home = callerRateLimitKey({ userId: "u1", cfConnectingIp: "198.51.100.7" });
    const cafe = callerRateLimitKey({ userId: "u1", cfConnectingIp: "203.0.113.9" });
    expect(home).toBe("user:u1");
    expect(cafe).toBe("user:u1");
    expect(home).toBe(cafe);
  });

  it("gives two guests on different IPs separate buckets", () => {
    expect(callerRateLimitKey({ userId: null, cfConnectingIp: "198.51.100.7" })).toBe(
      "ip:198.51.100.7",
    );
    expect(callerRateLimitKey({ userId: null, cfConnectingIp: "203.0.113.9" })).toBe(
      "ip:203.0.113.9",
    );
  });

  it("prefers cf-connecting-ip over x-forwarded-for", () => {
    expect(
      callerRateLimitKey({ cfConnectingIp: "198.51.100.7", xForwardedFor: "203.0.113.9" }),
    ).toBe("ip:198.51.100.7");
  });

  it("takes the first hop of a forwarded chain, trimmed", () => {
    expect(callerRateLimitKey({ xForwardedFor: "203.0.113.9, 70.41.3.18" })).toBe(
      "ip:203.0.113.9",
    );
  });

  it("falls back to the shared unknown bucket when nothing identifies the caller", () => {
    expect(callerRateLimitKey({})).toBe(GUEST_UNKNOWN);
    expect(GUEST_UNKNOWN).toBe("unknown");
  });

  it("treats an empty or whitespace user id as absent", () => {
    expect(callerRateLimitKey({ userId: "", cfConnectingIp: "198.51.100.7" })).toBe(
      "ip:198.51.100.7",
    );
    expect(callerRateLimitKey({ userId: "   ", cfConnectingIp: "198.51.100.7" })).toBe(
      "ip:198.51.100.7",
    );
  });

  it("trims a padded user id", () => {
    expect(callerRateLimitKey({ userId: "  u1  " })).toBe("user:u1");
  });

  it("never lets the user and ip namespaces collide", () => {
    expect(callerRateLimitKey({ userId: "vip" })).toBe("user:vip");
    expect(callerRateLimitKey({ cfConnectingIp: "vip" })).toBe("ip:vip");
  });

  it("falls back to x-forwarded-for when cf-connecting-ip is blank", () => {
    expect(callerRateLimitKey({ cfConnectingIp: "   ", xForwardedFor: "203.0.113.9" })).toBe(
      "ip:203.0.113.9",
    );
  });
});

describe("optionalSupabaseAuth", () => {
  // The key tests above must keep running even if this import cannot resolve in a
  // bare node environment, so the import is dynamic and confined to this one test.
  it("is exported from auth-middleware, which loads without Supabase env vars", async () => {
    const mod = await import("../src/integrations/supabase/auth-middleware");
    expect(mod.optionalSupabaseAuth).toBeDefined();
    expect(mod.optionalSupabaseAuth).toBeTruthy();
  });
});
