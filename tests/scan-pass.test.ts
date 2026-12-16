import { describe, expect, it } from "vitest";
import {
  SCAN_PASS_GRACE_MS,
  SCAN_PASS_MAX_TOKEN_LENGTH,
  SCAN_VALID_AFTER_MS,
  SCAN_VALID_BEFORE_MS,
  buildScanPassView,
  classifyScanPassWindow,
  isReservationId,
  maskPlate,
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

describe("maskPlate", () => {
  it("keeps the first two and last two characters and masks the middle", () => {
    expect(maskPlate("KA01AB1234")).toBe("KA••••••34");
    expect(maskPlate("AB1234")).toBe("AB••34");
  });

  it("fully masks short plates so the whole plate is never revealed", () => {
    expect(maskPlate("1234")).toBe("••••");
    expect(maskPlate("AB")).toBe("••");
    expect(maskPlate("A")).toBe("•");
  });

  it("returns null for missing or blank input", () => {
    expect(maskPlate(null)).toBeNull();
    expect(maskPlate(undefined)).toBeNull();
    expect(maskPlate("")).toBeNull();
    expect(maskPlate("   ")).toBeNull();
  });

  it("never returns the original plate and is stable", () => {
    for (const plate of ["KA01AB1234", "AB1234", "1234", "AB", "A"]) {
      expect(maskPlate(plate)).not.toBe(plate);
    }
    expect(maskPlate("KA01AB1234")).toBe(maskPlate("KA01AB1234"));
  });
});

describe("classifyScanPassWindow", () => {
  const START = Date.parse("2026-01-01T10:00:00.000Z");
  const END = START + 60 * 60 * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const at = (now: number, status = "active") =>
    classifyScanPassWindow({ status, startsAt: iso(START), endsAt: iso(END), now });

  it("uses a 15 minute lead-in and a 60 minute grace", () => {
    expect(SCAN_VALID_BEFORE_MS).toBe(15 * 60 * 1000);
    expect(SCAN_VALID_AFTER_MS).toBe(60 * 60 * 1000);
  });

  it("is not_yet before start - 15m", () => {
    expect(at(START - SCAN_VALID_BEFORE_MS - 1)).toBe("not_yet");
  });

  it("is valid at start - 15m and through the booking", () => {
    expect(at(START - SCAN_VALID_BEFORE_MS)).toBe("valid");
    expect(at(START - SCAN_VALID_BEFORE_MS + 1)).toBe("valid");
    expect(at(START)).toBe("valid");
    expect(at(START + 30 * 60 * 1000)).toBe("valid");
  });

  it("is valid at end + 60m and expired one millisecond later", () => {
    expect(at(END + SCAN_VALID_AFTER_MS)).toBe("valid");
    expect(at(END + SCAN_VALID_AFTER_MS + 1)).toBe("expired");
  });

  it("reports cancelled first, whatever the time", () => {
    expect(at(START, "cancelled")).toBe("cancelled");
    expect(at(END + SCAN_VALID_AFTER_MS + 1, "cancelled")).toBe("cancelled");
  });

  it("treats completed, upcoming and disputed as ordinary statuses", () => {
    expect(at(START, "completed")).toBe("valid");
    expect(at(START, "upcoming")).toBe("valid");
    expect(at(START, "disputed")).toBe("valid");
  });

  it("is invalid for missing or unparseable times and an inverted window", () => {
    expect(
      classifyScanPassWindow({
        status: "active",
        startsAt: null,
        endsAt: iso(END),
        now: START,
      }),
    ).toBe("invalid");
    expect(
      classifyScanPassWindow({
        status: "active",
        startsAt: iso(START),
        endsAt: "not-a-date",
        now: START,
      }),
    ).toBe("invalid");
    expect(
      classifyScanPassWindow({
        status: "active",
        startsAt: iso(END),
        endsAt: iso(START),
        now: START,
      }),
    ).toBe("invalid");
  });
});

describe("buildScanPassView", () => {
  it("masks the plate and serializes no raw plate or token", () => {
    const view = buildScanPassView({
      reservation: {
        status: "active",
        start_time: "2026-01-01T10:00:00.000Z",
        end_time: "2026-01-01T11:00:00.000Z",
        vehicle_plate: "KA01AB1234",
      },
      slot: { name: "Phoenix Mall", approx_area: "Velachery" },
      driver: { name: "Ravi Kumar" },
    });
    expect(view.plate).toBe("KA••••••34");
    expect(view.driverFirstName).toBe("Ravi");
    expect(view.slotName).toBe("Phoenix Mall");
    const json = JSON.stringify(view);
    expect(json).not.toContain("KA01AB1234");
    expect(json).not.toContain("token");
  });
});

describe("signing key has no service-role fallback", () => {
  it("fails closed when only SUPABASE_SERVICE_ROLE_KEY is set", () => {
    const previousSecret = process.env.SCAN_TOKEN_SECRET;
    const previousService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SCAN_TOKEN_SECRET;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret-should-not-be-used";
    try {
      expect(() => signScanPass(ID, Date.now() + 60_000)).toThrow(/not configured/);
      const structurallyValid = `v1.${Buffer.from(ID, "utf8").toString("base64url")}.${Date.now() + 60_000}.AAAA`;
      expect(() => verifyScanPass(structurallyValid)).toThrow(/not configured/);
    } finally {
      if (previousSecret !== undefined) process.env.SCAN_TOKEN_SECRET = previousSecret;
      if (previousService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = previousService;
      else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    }
  });
});
