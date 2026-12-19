import { describe, expect, it } from "vitest";
import {
  LISTING_PROGRESS_LABELS,
  OWNER_DOC_BUCKET,
  OWNER_DOC_FILE_ERRORS,
  OWNER_DOC_KINDS,
  OWNER_DOC_KIND_LABELS,
  OWNER_DOC_MAX_BYTES,
  OWNER_DOC_NOTE_MAX,
  OWNER_DOC_STATUS_LABELS,
  canUploadDocument,
  checkOwnerDocumentFile,
  documentDisplayStatus,
  formatUploadedAt,
  latestDocuments,
  listingProgress,
  ownerDocumentPath,
  type OwnerDocKind,
} from "../src/lib/owner-verification";

describe("owner document file checks", () => {
  it("accepts pdf, jpeg and png with their canonical extension and mime", () => {
    expect(checkOwnerDocumentFile({ type: "application/pdf", size: 1024 })).toEqual({
      ok: true,
      ext: "pdf",
      mime: "application/pdf",
    });
    expect(checkOwnerDocumentFile({ type: "image/jpeg", size: 1024 })).toEqual({
      ok: true,
      ext: "jpg",
      mime: "image/jpeg",
    });
    expect(checkOwnerDocumentFile({ type: "image/png", size: 1024 })).toEqual({
      ok: true,
      ext: "png",
      mime: "image/png",
    });
  });

  it("normalises mime casing and parameters", () => {
    expect(checkOwnerDocumentFile({ type: "IMAGE/PNG", size: 10 })).toEqual({
      ok: true,
      ext: "png",
      mime: "image/png",
    });
    expect(checkOwnerDocumentFile({ type: " application/pdf ; charset=binary", size: 10 })).toEqual({
      ok: true,
      ext: "pdf",
      mime: "application/pdf",
    });
  });

  it("allows exactly 5 MB and rejects anything larger", () => {
    expect(OWNER_DOC_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(checkOwnerDocumentFile({ type: "application/pdf", size: OWNER_DOC_MAX_BYTES })).toEqual({
      ok: true,
      ext: "pdf",
      mime: "application/pdf",
    });
    expect(
      checkOwnerDocumentFile({ type: "application/pdf", size: OWNER_DOC_MAX_BYTES + 1 }),
    ).toEqual({ ok: false, reason: "too_large" });
  });

  it("rejects empty files before checking type", () => {
    expect(checkOwnerDocumentFile({ type: "text/plain", size: 0 })).toEqual({
      ok: false,
      reason: "empty_file",
    });
  });

  it("rejects types the bucket does not allow", () => {
    for (const type of [
      "text/plain",
      "image/gif",
      "image/svg+xml",
      "application/zip",
      "application/octet-stream",
      "",
    ]) {
      expect(checkOwnerDocumentFile({ type, size: 100 })).toEqual({
        ok: false,
        reason: "unsupported_type",
      });
    }
  });

  it("gives a friendly fixed message per failure reason", () => {
    expect(OWNER_DOC_FILE_ERRORS.too_large).toMatch(/5 MB/);
    expect(OWNER_DOC_FILE_ERRORS.unsupported_type).toMatch(/PDF, JPG or PNG/);
    expect(OWNER_DOC_FILE_ERRORS.empty_file).toMatch(/empty/i);
  });
});

describe("owner document path", () => {
  it("puts the file under the owner's own folder with the canonical extension", () => {
    const owner = "11111111-2222-4333-8444-555555555555";
    expect(ownerDocumentPath(owner, "file-id", "jpg")).toBe(`${owner}/file-id.jpg`);
    expect(ownerDocumentPath(owner, "x", "pdf").startsWith(`${owner}/`)).toBe(true);
  });
});

describe("latestDocuments", () => {
  type Row = {
    id: string;
    kind: string;
    status: string;
    note?: string | null;
    created_at: string;
  };
  const row = (id: string, kind: string, created_at: string, status = "pending", note?: string): Row => ({
    id,
    kind,
    status,
    note,
    created_at,
  });

  it("returns null for both kinds when there are no rows", () => {
    expect(latestDocuments([])).toEqual({ id_proof: null, ownership_proof: null });
  });

  it("picks the newest row per kind regardless of input order", () => {
    const rows = [
      row("old-id", "id_proof", "2026-01-01T00:00:00.000Z", "approved"),
      row("new-own", "ownership_proof", "2026-03-01T00:00:00.000Z", "pending"),
      row("new-id", "id_proof", "2026-02-01T00:00:00.000Z", "rejected", "blurred"),
      row("old-own", "ownership_proof", "2026-01-15T00:00:00.000Z", "approved"),
    ];
    const latest = latestDocuments(rows);
    expect(latest.id_proof?.id).toBe("new-id");
    expect(latest.id_proof?.note).toBe("blurred");
    expect(latest.ownership_proof?.id).toBe("new-own");
    // input is not mutated
    expect(rows[0].id).toBe("old-id");
  });

  it("breaks identical timestamps by id descending", () => {
    const rows = [
      row("a", "id_proof", "2026-01-01T00:00:00.000Z", "approved"),
      row("b", "id_proof", "2026-01-01T00:00:00.000Z", "rejected"),
    ];
    expect(latestDocuments(rows).id_proof?.id).toBe("b");
  });

  it("ignores rows of unknown kinds", () => {
    const rows = [
      row("x", "other", "2026-05-01T00:00:00.000Z"),
      row("id", "id_proof", "2026-01-01T00:00:00.000Z"),
    ];
    const latest = latestDocuments(rows);
    expect(latest.id_proof?.id).toBe("id");
    expect(latest.ownership_proof).toBeNull();
  });
});

describe("document status helpers", () => {
  it("only allows uploads when not uploaded or rejected", () => {
    expect(canUploadDocument("not_uploaded")).toBe(true);
    expect(canUploadDocument("rejected")).toBe(true);
    expect(canUploadDocument("pending")).toBe(false);
    expect(canUploadDocument("approved")).toBe(false);
  });

  it("maps a row status to the display status, defaulting to not uploaded", () => {
    expect(documentDisplayStatus(null)).toBe("not_uploaded");
    expect(documentDisplayStatus(undefined)).toBe("not_uploaded");
    expect(documentDisplayStatus({ status: "pending" })).toBe("pending");
    expect(documentDisplayStatus({ status: "approved" })).toBe("approved");
    expect(documentDisplayStatus({ status: "rejected" })).toBe("rejected");
    expect(documentDisplayStatus({ status: "something-else" })).toBe("not_uploaded");
  });

  it("exposes the expected labels", () => {
    expect(OWNER_DOC_STATUS_LABELS).toEqual({
      not_uploaded: "Not uploaded",
      pending: "Pending review",
      approved: "Approved",
      rejected: "Rejected",
    });
    expect(OWNER_DOC_KINDS).toEqual(["id_proof", "ownership_proof"]);
    expect(OWNER_DOC_KIND_LABELS.id_proof).toBe("ID proof");
    expect(OWNER_DOC_KIND_LABELS.ownership_proof).toBe("Ownership proof");
    expect(OWNER_DOC_BUCKET).toBe("owner-docs");
    expect(OWNER_DOC_NOTE_MAX).toBe(500);
  });
});

describe("listingProgress", () => {
  const progress = (approvalStatus: string | null | undefined, ownerVerified: boolean) =>
    listingProgress({ approvalStatus, ownerVerified });

  it("keeps approved listings approved whatever the documents say", () => {
    expect(progress("approved", true)).toBe("approved");
    expect(progress("approved", false)).toBe("approved");
  });

  it("keeps rejected listings rejected", () => {
    expect(progress("rejected", true)).toBe("rejected");
    expect(progress("rejected", false)).toBe("rejected");
  });

  it("waits for documents while the owner is not verified", () => {
    expect(progress("pending", false)).toBe("waiting_for_documents");
    expect(progress(null, false)).toBe("waiting_for_documents");
    expect(progress(undefined, false)).toBe("waiting_for_documents");
  });

  it("waits for the admin once the owner is verified", () => {
    expect(progress("pending", true)).toBe("waiting_for_admin");
    expect(progress(null, true)).toBe("waiting_for_admin");
  });

  it("labels the three visible states", () => {
    expect(LISTING_PROGRESS_LABELS).toEqual({
      approved: "Approved",
      waiting_for_documents: "Waiting for documents",
      waiting_for_admin: "Waiting for admin",
    });
  });
});

describe("formatUploadedAt", () => {
  it("returns a dash for missing or unparseable timestamps", () => {
    expect(formatUploadedAt(null)).toBe("—");
    expect(formatUploadedAt(undefined)).toBe("—");
    expect(formatUploadedAt("")).toBe("—");
    expect(formatUploadedAt("not-a-date")).toBe("—");
  });

  it("formats a real timestamp", () => {
    const out = formatUploadedAt("2026-01-02T10:00:00.000Z");
    expect(out).toContain("2026");
    expect(out).toContain("Jan");
  });
});

// Keep the OwnerDocKind import meaningful for readers checking the helper's public types.
const kinds: readonly OwnerDocKind[] = OWNER_DOC_KINDS;
describe("kind coverage", () => {
  it("every kind has a label and is covered by the upload rules", () => {
    for (const kind of kinds) expect(OWNER_DOC_KIND_LABELS[kind]).toBeTruthy();
  });
});
