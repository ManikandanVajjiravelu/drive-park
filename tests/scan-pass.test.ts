import { describe, expect, it } from "vitest";
import {
  SCAN_PASS_GRACE_MS,
  SCAN_PASS_MAX_TOKEN_LENGTH,
  isReservationId,
  scanPassExpiry,
  scanPassPath,
  scanPassSignedPayload,
  scanPassUrl,
  splitScanPassToken,
} from "../src/lib/scan-pass";
import { signScanPass, verifyScanPass } from "../src/lib/scan-pass.server";

const ID = "3f1c8e4a-9b2d-4c6f-8a1e-2d5b7c9e0f13";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";
const KEY = Buffer.from("test-secret");
const OTHER_KEY = Buffer.from("another-secret");

describe("pass expiry", () => {
  it("is the booking end plus a two hour grace", () => {
    const end = "2026-01-01T10:00:00.000Z";
    expect(SCAN_PASS_GRACE_MS).toBe(7_200_000);
    expect(scanPassExpiry(end)).toBe(Date.parse(end) + SCAN_PASS_GRACE_MS);
  });

  it("refuses to guess when the end time is unusable", () => {
    expect(scanPassExpiry(null)).toBeNull();
    expect(scanPassExpiry(undefined)).toBeNull();
    expect(scanPassExpiry("")).toBeNull();
    expect(scanPassExpiry("not-a-date")).toBeNull();
  });
});

describe("token shape", () => {
  it("recognises reservation ids only", () => {
    expect(isReservationId(ID)).toBe(true);
    expect(isReservationId("nope")).toBe(false);
    expect(isReservationId(`${ID}-extra`)).toBe(false);
  });

  it("keeps the token as one encoded path segment", () => {
    expect(scanPassPath("v1.a.b.c")).toBe("/scan/v1.a.b.c");
    expect(scanPassPath("a/b")).toBe("/scan/a%2Fb");
    expect(scanPassPath("a b")).toBe("/scan/a%20b");
  });

  it("builds an absolute URL without doubling the slash", () => {
    expect(scanPassUrl("tok", "https://usop.app")).toBe("https://usop.app/scan/tok");
    expect(scanPassUrl("tok", "https://usop.app/")).toBe("https://usop.app/scan/tok");
  });

  it("splits only well-formed tokens", () => {
    const token = signScanPass(ID, Date.now() + 60_000, KEY);
    expect(splitScanPassToken(token)).toMatchObject({ version: "v1" });
    expect(splitScanPassToken("")).toBeNull();
    expect(splitScanPassToken("v1")).toBeNull();
    expect(splitScanPassToken("v1.a.b")).toBeNull();
    expect(splitScanPassToken(`v2.${"a".repeat(10)}.${Date.now()}.sig`)).toBeNull();
    expect(splitScanPassToken("x".repeat(SCAN_PASS_MAX_TOKEN_LENGTH + 1))).toBeNull();
  });

  it("signs the version, reservation and expiry — never the signature", () => {
    expect(scanPassSignedPayload({ version: "v1", reservationPart: "ID", expiresPart: "42" })).toBe(
      "v1.ID.42",
    );
  });
});

describe("signScanPass", () => {
  it("round-trips through verify", () => {
    const expiresAtMs = Date.now() + 60_000;
    const token = signScanPass(ID, expiresAtMs, KEY);
    expect(verifyScanPass(token, Date.now(), KEY)).toEqual({
      ok: true,
      payload: { reservationId: ID, expiresAtMs },
    });
  });

  it("refuses to sign anything that is not a reservation id", () => {
    expect(() => signScanPass("not-a-uuid", Date.now(), KEY)).toThrow(/reservation id/);
  });

  it("refuses non-integer and non-positive expiries", () => {
    expect(() => signScanPass(ID, 1.5, KEY)).toThrow(/expiry/);
    expect(() => signScanPass(ID, 0, KEY)).toThrow(/expiry/);
    expect(() => signScanPass(ID, -10, KEY)).toThrow(/expiry/);
  });
});

describe("verifyScanPass", () => {
  const base = () => {
    const expiresAtMs = Date.now() + 60_000;
    return { token: signScanPass(ID, expiresAtMs, KEY), expiresAtMs };
  };

  it("rejects a token whose reservation was swapped", () => {
    const { token } = base();
    const parts = splitScanPassToken(token)!;
    const swapped = `${parts.version}.${Buffer.from(OTHER_ID).toString("base64url")}.${parts.expiresPart}.${parts.signaturePart}`;
    expect(verifyScanPass(swapped, Date.now(), KEY)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects an extended expiry", () => {
    const { token, expiresAtMs } = base();
    const parts = splitScanPassToken(token)!;
    const extended = `${parts.version}.${parts.reservationPart}.${expiresAtMs + 3_600_000}.${parts.signaturePart}`;
    expect(verifyScanPass(extended, Date.now(), KEY)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a token signed with a different secret", () => {
    const token = signScanPass(ID, Date.now() + 60_000, OTHER_KEY);
    expect(verifyScanPass(token, Date.now(), KEY)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("reports expiry only for a correctly signed token", () => {
    const token = signScanPass(ID, Date.now() - 1_000, KEY);
    expect(verifyScanPass(token, Date.now(), KEY)).toEqual({ ok: false, reason: "expired" });
  });

  it("treats forged or truncated tokens as malformed, not expired", () => {
    expect(verifyScanPass("", Date.now(), KEY)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyScanPass("v1.abc.999.def", Date.now(), KEY)).toEqual({
      ok: false,
      reason: "malformed",
    });
    const { token } = base();
    // A truncated signature keeps the four-part shape: bad signature, not malformed.
    expect(verifyScanPass(token.slice(0, -4), Date.now(), KEY)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("signing key resolution", () => {
  it("uses SCAN_TOKEN_SECRET when present", () => {
    const previous = process.env.SCAN_TOKEN_SECRET;
    process.env.SCAN_TOKEN_SECRET = "env-secret";
    try {
      const token = signScanPass(ID, Date.now() + 60_000);
      expect(verifyScanPass(token).ok).toBe(true);
      // A token signed with an explicit key must not verify against the env secret.
      const explicit = signScanPass(ID, Date.now() + 60_000, KEY);
      expect(verifyScanPass(explicit)).toEqual({ ok: false, reason: "bad_signature" });
    } finally {
      if (previous === undefined) delete process.env.SCAN_TOKEN_SECRET;
      else process.env.SCAN_TOKEN_SECRET = previous;
    }
  });

  it("fails loudly when no secret is configured at all", () => {
    const previousSecret = process.env.SCAN_TOKEN_SECRET;
    const previousService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SCAN_TOKEN_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(() => signScanPass(ID, Date.now() + 60_000)).toThrow(/not configured/);
      // Structurally valid (uuid + numeric expiry) so verification reaches the key lookup.
      const structurallyValid = `v1.${Buffer.from(ID, "utf8").toString("base64url")}.${Date.now() + 60_000}.AAAA`;
      expect(() => verifyScanPass(structurallyValid)).toThrow(/not configured/);
    } finally {
      if (previousSecret !== undefined) process.env.SCAN_TOKEN_SECRET = previousSecret;
      if (previousService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = previousService;
    }
  });
});
