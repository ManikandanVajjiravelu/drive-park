import { describe, expect, it } from "vitest";
import {
  isExpiredAccessToken,
  resolveAccessToken,
} from "../src/integrations/supabase/auth-middleware";

function b64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function makeJwt(payload: Record<string, unknown> = { sub: "user-1", exp: 4_102_444_800 }): string {
  return `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(
    JSON.stringify(payload),
  )}.signature`;
}

function cookieFor(
  token: string,
  options: { base64?: boolean; chunk?: number } = {},
): Record<string, string> {
  const json = JSON.stringify({ access_token: token, refresh_token: "refresh" });
  const encoded = options.base64 ? `base64-${Buffer.from(json, "utf8").toString("base64url")}` : json;
  const chunks = options.chunk ?? 1;
  if (chunks <= 1) return { "sb-testproj-auth-token": encoded };

  const size = Math.ceil(encoded.length / chunks);
  const cookies: Record<string, string> = {};
  for (let index = 0; index < chunks; index += 1) {
    cookies[`sb-testproj-auth-token.${index}`] = encoded.slice(index * size, (index + 1) * size);
  }
  return cookies;
}

describe("resolveAccessToken", () => {
  it("resolves a valid Bearer token", () => {
    const token = makeJwt();
    expect(resolveAccessToken({ authorization: `Bearer ${token}`, cookies: {} })).toEqual({
      ok: true,
      source: "bearer",
      token,
    });
  });

  it("prefers the Bearer token over a cookie", () => {
    const bearer = makeJwt({ sub: "bearer-user", exp: 4_102_444_800 });
    const cookie = makeJwt({ sub: "cookie-user", exp: 4_102_444_800 });
    const result = resolveAccessToken({
      authorization: `Bearer ${bearer}`,
      cookies: cookieFor(cookie, { base64: true }),
    });
    expect(result).toEqual({ ok: true, source: "bearer", token: bearer });
  });

  it("falls back to a cookie only when the Authorization header is absent", () => {
    const token = makeJwt();
    expect(
      resolveAccessToken({ authorization: null, cookies: cookieFor(token, { base64: true }) }),
    ).toEqual({ ok: true, source: "cookie", token });
    expect(
      resolveAccessToken({ authorization: undefined, cookies: cookieFor(token) }),
    ).toEqual({ ok: true, source: "cookie", token });
  });

  it("reassembles a chunked, base64-prefixed cookie", () => {
    const token = makeJwt();
    const result = resolveAccessToken({
      authorization: null,
      cookies: cookieFor(token, { base64: true, chunk: 3 }),
    });
    expect(result).toEqual({ ok: true, source: "cookie", token });
  });

  it("fails when there is neither a header nor a cookie", () => {
    expect(resolveAccessToken({ authorization: null, cookies: {} })).toEqual({
      ok: false,
      reason: "no-authorization",
    });
  });

  it("fails on a malformed Authorization header and does not fall back to the cookie", () => {
    const token = makeJwt();
    for (const authorization of ["Basic abc", "bearer abc", "Bearer", "Bearer "]) {
      const result = resolveAccessToken({
        authorization,
        cookies: cookieFor(token, { base64: true }),
      });
      expect(result.ok).toBe(false);
    }
  });

  it("fails on a malformed token", () => {
    expect(
      resolveAccessToken({ authorization: "Bearer abc", cookies: {} }),
    ).toEqual({ ok: false, reason: "malformed-token" });
    expect(
      resolveAccessToken({ authorization: "Bearer a.b", cookies: {} }),
    ).toEqual({ ok: false, reason: "malformed-token" });
  });

  it("fails on a malformed cookie token", () => {
    expect(
      resolveAccessToken({ authorization: null, cookies: cookieFor("not.a.jwt.here") }),
    ).toEqual({ ok: false, reason: "malformed-token" });
  });
});

describe("isExpiredAccessToken", () => {
  const now = 1_000_000_000_000;

  it("is false for a token expiring in the future", () => {
    const token = makeJwt({ sub: "u", exp: now / 1000 + 60 });
    expect(isExpiredAccessToken(token, now)).toBe(false);
  });

  it("is true for a token whose exp has passed", () => {
    const token = makeJwt({ sub: "u", exp: now / 1000 - 1 });
    expect(isExpiredAccessToken(token, now)).toBe(true);
  });

  it("treats the exact expiry instant as expired", () => {
    const token = makeJwt({ sub: "u", exp: now / 1000 });
    expect(isExpiredAccessToken(token, now)).toBe(true);
  });

  it("does not treat a token with no exp as expired here", () => {
    const token = makeJwt({ sub: "u" });
    expect(isExpiredAccessToken(token, now)).toBe(false);
  });

  it("treats an undecodable token as expired", () => {
    expect(isExpiredAccessToken("not-a-jwt", now)).toBe(true);
    expect(isExpiredAccessToken("a.!!!.c", now)).toBe(true);
  });
});
