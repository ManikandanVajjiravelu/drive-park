import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const RECONCILE_PATH = join(ROOT, "scripts/usop-002a/reconcile-a1.sql");
const ROLLBACK_PATH = join(ROOT, "scripts/usop-002a/rollback-test-bays.sql");
const JOURNAL_PATH = join(ROOT, "drizzle/migrations/meta/_journal.json");

const A1 = "fd445a29-4bdd-45cd-a48f-39061160ff8d";
const A1_SLOT = "788468f6-c49b-4bc3-b4cb-225e4d4b6424";
const CANONICAL_BAYS: Record<string, string> = {
  A1: A1_SLOT,
  A2: "e5586b75-7b6c-4b39-8026-79a7f462fef5",
  A3: "f1f029fc-b2a8-409b-92ee-214ab3b1aee9",
  A4: "d2b8d98c-ac38-4233-885d-08ca67f5f867",
  A5: "b07836fa-c4a0-4191-b2b3-ea17dd005c98",
  A6: "9521a93c-9cf3-442b-ba77-aeeb4749867e",
  A7: "9915fb9e-036e-41e6-aeb8-c3b189506cff",
  A8: "cbca6e77-be2b-422f-ac62-1814cc61e3c5",
  A9: "2e6c8a1c-b11e-4611-9746-b3589641db1b",
  A10: "0264a9ad-ad32-4ce1-9c95-97b98a769630",
  A11: "caa900c5-75ec-44e5-8da5-bf0ca1c1fe93",
  A12: "0b9a408e-0619-49ab-9d00-3a99453a0a5a",
};
const OLD_MALFORMED_A5 = "b07836fa-c4a0-4191-b2b3-ea17dd505c98";
const OWNER = "eee8d1e8-8379-4ba8-885e-7c786e03e676";
const LOT = "1c4a44ee-274e-4719-a786-955929542e17";

const reconcileSql = readFileSync(RECONCILE_PATH, "utf8");
const rollbackSql = readFileSync(ROLLBACK_PATH, "utf8");
const journal = JSON.parse(readFileSync(JOURNAL_PATH, "utf8")) as {
  entries: Array<{ tag: string }>;
};

describe("USOP-002A/B remediation is a controlled one-off, not a migration", () => {
  it("keeps the A1 correction and rollback under scripts/usop-002a, out of migration history", () => {
    expect(existsSync(RECONCILE_PATH)).toBe(true);
    expect(existsSync(ROLLBACK_PATH)).toBe(true);
    expect(existsSync(join(ROOT, "drizzle/migrations/0029_usop_002a_a1_reconciliation.sql"))).toBe(
      false,
    );
    expect(journal.entries.some((entry) => entry.tag.includes("usop_002a"))).toBe(false);
  });

  it("does not delete or reactivate data, change approvals/ownership or alter schema", () => {
    for (const sql of [reconcileSql, rollbackSql]) {
      expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
      expect(sql).not.toMatch(/\bDROP\s+(TABLE|TRIGGER|POLICY|FUNCTION)\b/i);
      expect(sql).not.toMatch(/\bALTER\s+TABLE\b/i);
      expect(sql).not.toMatch(/\bCREATE\s+(TABLE|TRIGGER|POLICY|FUNCTION|INDEX)\b/i);
      expect(sql).not.toMatch(/\bSET\b[^;\n]*\bapproval_status\s*=/i);
      expect(sql).not.toMatch(/\bSET\b[^;\n]*\bowner_id\s*=/i);
    }
  });
});

describe("A1 reconciliation one-off SQL", () => {
  it("runs as one transaction with a timeout and targets the exact A1 fixture", () => {
    expect(reconcileSql).toMatch(/^BEGIN;\s*$/m);
    expect(reconcileSql).toMatch(/^COMMIT;\s*$/m);
    expect(reconcileSql).toContain("SET LOCAL statement_timeout");
    expect(reconcileSql).toContain(`c_reservation uuid := '${A1}'`);
    expect(reconcileSql).toContain(`c_slot        uuid := '${A1_SLOT}'`);
    expect(reconcileSql).toContain("'2026-12-16T14:13:53.445Z'");
    expect(reconcileSql).toContain("c_expected_total  numeric := 288");
    expect(reconcileSql).toContain("FOR UPDATE");
  });

  it("fails closed on money, promo, extension, status, price and expiry drift", () => {
    expect(reconcileSql).toContain("FROM public.payments WHERE reservation_id = c_reservation");
    expect(reconcileSql).toContain("FROM public.refunds WHERE reservation_id = c_reservation");
    expect(reconcileSql).toContain(
      "FROM public.promo_redemptions WHERE reservation_id = c_reservation",
    );
    expect(reconcileSql).toContain("v_row.pending_extension IS NOT NULL");
    expect(reconcileSql).toContain("v_row.status IS DISTINCT FROM 'cancelled'");
    expect(reconcileSql).toContain(
      "v_row.final_price IS NOT NULL AND v_row.final_price IS DISTINCT FROM 0",
    );
    expect(reconcileSql).toContain(
      "v_row.payment_expires_at IS NOT NULL AND v_row.payment_expires_at IS DISTINCT FROM c_expected_expiry",
    );
    expect(reconcileSql).toContain("v_payments > 0 OR v_refunds > 0");
    expect(reconcileSql).toContain("v_updated <> 1");
    expect(reconcileSql).toContain("v_after_balance IS DISTINCT FROM 0");
  });

  it("only clears the hold and zeroes final_price; it does not change status, amount_charged, payments or refunds", () => {
    expect(reconcileSql).toMatch(/SET final_price = 0,\s*\n\s*payment_expires_at = NULL/);
    expect(reconcileSql).not.toMatch(/SET\s+status\s*=/i);
    expect(reconcileSql).not.toMatch(/SET\s+amount_charged\s*=/i);
    expect(reconcileSql).not.toMatch(/\bUPDATE\s+public\.payments\b/i);
    expect(reconcileSql).not.toMatch(/\bUPDATE\s+public\.refunds\b/i);
    expect(reconcileSql).not.toMatch(/\bUPDATE\s+public\.slots\b/i);
    expect(reconcileSql).not.toMatch(/log_payment_event\(/i);
  });

  it("appends one truthful, deduplicated audit event without backdating or pretending to be hold_expired", () => {
    expect(reconcileSql).toContain("'manual_hold_reconciled'");
    expect(reconcileSql).toContain("'operator:usop-002a'");
    expect(reconcileSql).toContain("A1 was manually cancelled before hold expiry");
    expect(reconcileSql).toContain("'observed_before'");
    expect(reconcileSql).toContain("'corrected'");
    expect(reconcileSql).toContain("'balance_paise', v_before_balance");
    expect(reconcileSql).toContain("'balance_paise', v_after_balance");
    expect(reconcileSql).toContain("WHERE NOT EXISTS (");
    expect(reconcileSql).toContain("pe.kind = 'manual_hold_reconciled'");
    // It must not write the event as a hold_expired kind or backdate created_at.
    expect(reconcileSql).not.toMatch(/kind\s*=\s*'hold_expired'/i);
    expect(reconcileSql).not.toMatch(/'hold_expired'\s*,/i);
    expect(reconcileSql).not.toMatch(/created_at\s*=\s*'/i);
  });
});

describe("guarded rollback one-off SQL", () => {
  it("contains all 12 canonical UUIDs exactly, with the corrected A5 and no old typo", () => {
    const block = rollbackSql.match(/c_ids uuid\[\] := ARRAY\[([\s\S]*?)\]::uuid\[\]/)?.[1] ?? "";
    const ids = [...block.matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1]);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    expect(new Set(ids)).toEqual(new Set(Object.values(CANONICAL_BAYS)));
    expect(ids).toContain(CANONICAL_BAYS.A5);
    expect(rollbackSql).not.toContain(OLD_MALFORMED_A5);
  });

  it("restores the actual archive changes: archived=false, is_available=true, status=open", () => {
    expect(rollbackSql).toMatch(/SET archived = false,\s*is_available = true,\s*status = 'open'/);
    expect(rollbackSql).toContain("AND archived = true");
    expect(rollbackSql).toContain("AND is_available = false");
    expect(rollbackSql).toContain("AND status = 'open'");
    expect(rollbackSql).toContain(`c_owner uuid := '${OWNER}'`);
    expect(rollbackSql).toContain(`c_lot uuid := '${LOT}'`);
  });

  it("locks, verifies exactly 12 rows, raises to abort on mismatch and never touches unrelated rows", () => {
    expect(rollbackSql).toContain("FOR UPDATE");
    expect(rollbackSql).toContain("c_expected int := 12");
    expect(rollbackSql).toContain("GET DIAGNOSTICS v_locked = ROW_COUNT");
    expect(rollbackSql).toContain("IF v_locked <> c_expected THEN");
    expect(rollbackSql).toContain("GET DIAGNOSTICS v_updated = ROW_COUNT");
    expect(rollbackSql).toContain("IF v_updated <> c_expected THEN");
    expect((rollbackSql.match(/RAISE EXCEPTION/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(rollbackSql).toMatch(/^BEGIN;\s*$/m);
    expect(rollbackSql).toMatch(/^COMMIT;\s*$/m);
    expect(rollbackSql).not.toMatch(/\bUPDATE\s+public\.reservations\b/i);
    expect(rollbackSql).not.toMatch(/\bUPDATE\s+public\.payments\b/i);
    expect(rollbackSql).not.toMatch(/\bUPDATE\s+public\.refunds\b/i);
    expect(rollbackSql).not.toMatch(/\bpayment_events\b/i);
    expect(rollbackSql).not.toMatch(/SET\s+approval_status\s*=/i);
    expect(rollbackSql).not.toMatch(/SET\s+owner_id\s*=/i);
  });
});
