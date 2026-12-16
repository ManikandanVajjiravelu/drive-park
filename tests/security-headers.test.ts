import { describe, expect, it } from "vitest";
import {
  HSTS_VALUE,
  REPORT_ONLY_CSP,
  applySecurityHeaders,
  buildSecurityHeaders,
  isScanPath,
} from "../src/lib/security-headers";

function setCookiesOf(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie();
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

describe("buildSecurityHeaders", () => {
  it("sets every always-on enforcing header", () => {
    const headers = buildSecurityHeaders("/map", true);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=(self)");
  });

  it("puts the CSP in the report-only header and never in the enforcing one", () => {
    const headers = buildSecurityHeaders("/map", true);
    expect(headers["Content-Security-Policy-Report-Only"]).toBe(REPORT_ONLY_CSP);
    expect(headers).not.toHaveProperty("Content-Security-Policy");
  });

  it("has the exact approved CSP directive string", () => {
    expect(REPORT_ONLY_CSP).toBe(
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://maps.gstatic.com https://checkout.razorpay.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https://*.supabase.co https://*.googleapis.com https://*.gstatic.com https://*.razorpay.com",
        "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com",
        "frame-src https://*.razorpay.com https://api.razorpay.com",
        "worker-src 'self' blob:",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
  });

  it("adds no-store and no-referrer on scan paths", () => {
    for (const path of ["/scan/abc", "/scan/abc/def", "/scan/"]) {
      const headers = buildSecurityHeaders(path, true);
      expect(headers["Cache-Control"]).toBe("no-store");
      expect(headers["Referrer-Policy"]).toBe("no-referrer");
    }
  });

  it("does not treat /scan without a slash or /scanfoo as scan paths", () => {
    expect(isScanPath("/scan")).toBe(false);
    expect(isScanPath("/scanfoo")).toBe(false);
    expect(isScanPath("/map")).toBe(false);
    for (const path of ["/scan", "/scanfoo", "/map"]) {
      const headers = buildSecurityHeaders(path, true);
      expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
      expect(headers["Cache-Control"]).toBeUndefined();
    }
  });

  it("omits HSTS on plain http and includes the exact value on https", () => {
    expect(buildSecurityHeaders("/map", false)["Strict-Transport-Security"]).toBeUndefined();
    expect(buildSecurityHeaders("/map", true)["Strict-Transport-Security"]).toBe(HSTS_VALUE);
    expect(HSTS_VALUE).toBe("max-age=31536000; includeSubDomains");
  });

  it("is deterministic, including key order", () => {
    const a = buildSecurityHeaders("/map", true);
    const b = buildSecurityHeaders("/map", true);
    expect(a).toEqual(b);
    expect(Object.keys(a)).toEqual(Object.keys(b));
  });

  it("never contains secret-like material", () => {
    const serialised = JSON.stringify(buildSecurityHeaders("/scan/abc", true));
    for (const needle of ["sb_secret", "sb_publishable", "service_role", "eyJ", "token="]) {
      expect(serialised).not.toContain(needle);
    }
  });
});

describe("applySecurityHeaders", () => {
  it("preserves status, body and content-type while adding the headers", async () => {
    const original = new Response("hello body", {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
    const wrapped = applySecurityHeaders(original, "/map", true);
    expect(wrapped.status).toBe(200);
    expect(wrapped.headers.get("content-type")).toBe("text/plain");
    expect(await wrapped.text()).toBe("hello body");
    expect(wrapped.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("overrides a conflicting existing security header", () => {
    const original = new Response("x", {
      status: 200,
      headers: { "X-Frame-Options": "ALLOWALL", "Referrer-Policy": "unsafe-url" },
    });
    const wrapped = applySecurityHeaders(original, "/map", true);
    expect(wrapped.headers.get("X-Frame-Options")).toBe("DENY");
    expect(wrapped.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("keeps two Set-Cookie headers as two, untouched", () => {
    const original = new Response("x", { status: 200 });
    original.headers.append("Set-Cookie", "a=1; Path=/");
    original.headers.append("Set-Cookie", "b=2; Path=/");
    const wrapped = applySecurityHeaders(original, "/map", true);
    expect(setCookiesOf(wrapped.headers)).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });

  it("does not throw on a null-body status", () => {
    const original = new Response(null, { status: 204 });
    const wrapped = applySecurityHeaders(original, "/map", true);
    expect(wrapped.status).toBe(204);
    expect(wrapped.body).toBeNull();
    expect(wrapped.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});
