/**
 * Entry-pass signing and verification. Server only: node:crypto and the signing secret must
 * never reach the browser bundle.
 *
 * The HMAC is keyed with SCAN_TOKEN_SECRET when configured, otherwise with the service-role
 * key — the scanner already requires that key for its admin read, so no new configuration is
 * needed for the feature to work. Neither value ever leaves this module.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  SCAN_PASS_VERSION,
  isReservationId,
  scanPassSignedPayload,
  splitScanPassToken,
  type ScanPassVerification,
} from "./scan-pass";

export function signingKey(): Buffer {
  const secret =
    process.env.SCAN_TOKEN_SECRET?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) throw new Error("Scan pass signing secret is not configured");
  return Buffer.from(secret, "utf8");
}

function signatureFor(
  parts: { version: string; reservationPart: string; expiresPart: string },
  key: Buffer,
): Buffer {
  return createHmac("sha256", key).update(scanPassSignedPayload(parts)).digest();
}

/**
 * Sign a pass for `reservationId` until `expiresAtMs`. Both inputs are validated: a caller
 * cannot mint a pass for something that is not a reservation id.
 */
export function signScanPass(
  reservationId: string,
  expiresAtMs: number,
  key: Buffer = signingKey(),
): string {
  if (!isReservationId(reservationId)) throw new Error("A pass needs a reservation id");
  if (!Number.isInteger(expiresAtMs) || expiresAtMs <= 0)
    throw new Error("A pass needs a positive integer expiry");
  const reservationPart = Buffer.from(reservationId, "utf8").toString("base64url");
  const expiresPart = String(expiresAtMs);
  const signature = signatureFor(
    { version: SCAN_PASS_VERSION, reservationPart, expiresPart },
    key,
  ).toString("base64url");
  return `${SCAN_PASS_VERSION}.${reservationPart}.${expiresPart}.${signature}`;
}

/**
 * Verify a pass. Structural failures and bad signatures are indistinguishable to the caller
 * on purpose ("invalid"), while a genuinely expired pass is reported as such: only someone
 * holding a valid signature can reach that branch.
 */
export function verifyScanPass(
  token: string,
  nowMs: number = Date.now(),
  key?: Buffer,
): ScanPassVerification {
  const parts = splitScanPassToken(token);
  if (!parts) return { ok: false, reason: "malformed" };

  let reservationId: string;
  try {
    reservationId = Buffer.from(parts.reservationPart, "base64url").toString("utf8");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isReservationId(reservationId)) return { ok: false, reason: "malformed" };

  const expiresAtMs = Number(parts.expiresPart);
  if (!Number.isInteger(expiresAtMs) || expiresAtMs <= 0) return { ok: false, reason: "malformed" };

  const expected = signatureFor(
    {
      version: parts.version,
      reservationPart: parts.reservationPart,
      expiresPart: parts.expiresPart,
    },
    key ?? signingKey(),
  );
  // base64url decoding is lenient; length equality plus a constant-time compare is the check.
  const actual = Buffer.from(parts.signaturePart, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return { ok: false, reason: "bad_signature" };

  if (expiresAtMs <= nowMs) return { ok: false, reason: "expired" };
  return { ok: true, payload: { reservationId, expiresAtMs } };
}
