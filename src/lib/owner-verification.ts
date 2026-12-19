/**
 * Pure rules for host verification documents, shared by the owner screen, the admin
 * review screen and the My Slots progress lines. No Supabase, React or DOM here.
 *
 * The database enforces the same limits independently: the owner-docs bucket allows only
 * pdf/jpeg/png up to 5 MB, and a rejection note is at most 500 characters (0011).
 */

export const OWNER_DOC_BUCKET = "owner-docs";
export const OWNER_DOC_MAX_BYTES = 5 * 1024 * 1024;
export const OWNER_DOC_NOTE_MAX = 500;

export const OWNER_DOC_KINDS = ["id_proof", "ownership_proof"] as const;
export type OwnerDocKind = (typeof OWNER_DOC_KINDS)[number];

export type OwnerDocStatus = "pending" | "approved" | "rejected";
export type OwnerDocDisplayStatus = OwnerDocStatus | "not_uploaded";

export const OWNER_DOC_KIND_LABELS: Record<OwnerDocKind, string> = {
  id_proof: "ID proof",
  ownership_proof: "Ownership proof",
};

export const OWNER_DOC_STATUS_LABELS: Record<OwnerDocDisplayStatus, string> = {
  not_uploaded: "Not uploaded",
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export const OWNER_DOC_UPLOAD_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

const MIME_TO_EXT = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
} as const;

export type OwnerDocExt = (typeof MIME_TO_EXT)[keyof typeof MIME_TO_EXT];
export type OwnerDocMime = keyof typeof MIME_TO_EXT;

export type OwnerDocFileError = "empty_file" | "too_large" | "unsupported_type";

export type OwnerDocFileCheck =
  | { ok: true; ext: OwnerDocExt; mime: OwnerDocMime }
  | { ok: false; reason: OwnerDocFileError };

export const OWNER_DOC_FILE_ERRORS: Record<OwnerDocFileError, string> = {
  empty_file: "That file is empty. Choose another file.",
  too_large: "That file is too large. The maximum is 5 MB.",
  unsupported_type: "Only PDF, JPG or PNG files are accepted.",
};

/**
 * Validate type (pdf, jpg, png) and size (≤ 5 MB) before uploading. The MIME type is
 * normalised (lower-case, parameters stripped) and decides the stored extension; the
 * file name is not trusted.
 */
export function checkOwnerDocumentFile(file: { type: string; size: number }): OwnerDocFileCheck {
  if (!(file.size > 0)) return { ok: false, reason: "empty_file" };
  if (file.size > OWNER_DOC_MAX_BYTES) return { ok: false, reason: "too_large" };
  const mime = (file.type ?? "").split(";")[0].trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MIME_TO_EXT, mime)) {
    return { ok: false, reason: "unsupported_type" };
  }
  const canonical = mime as OwnerDocMime;
  return { ok: true, ext: MIME_TO_EXT[canonical], mime: canonical };
}

/**
 * Storage path that satisfies both the bucket policy (first folder = caller's user id)
 * and the owner_documents insert guard (storage_path starts with "<owner_id>/").
 */
export function ownerDocumentPath(ownerId: string, fileId: string, ext: OwnerDocExt): string {
  return `${ownerId}/${fileId}.${ext}`;
}

export type OwnerDocRowLike = {
  id: string;
  kind: string;
  status: string;
  note?: string | null;
  created_at: string;
};

/**
 * Pick the latest row per kind (created_at desc, id desc). History rows are kept in the
 * table; only the newest row of each kind decides verification.
 */
export function latestDocuments<T extends OwnerDocRowLike>(
  rows: readonly T[],
): { id_proof: T | null; ownership_proof: T | null } {
  const sorted = [...rows].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
  const out: { id_proof: T | null; ownership_proof: T | null } = {
    id_proof: null,
    ownership_proof: null,
  };
  for (const row of sorted) {
    if (row.kind === "id_proof" && !out.id_proof) out.id_proof = row;
    else if (row.kind === "ownership_proof" && !out.ownership_proof) out.ownership_proof = row;
  }
  return out;
}

/** Only a missing or rejected document can be uploaded/replaced from the owner screen. */
export function canUploadDocument(status: OwnerDocDisplayStatus): boolean {
  return status === "not_uploaded" || status === "rejected";
}

/** Display status for a kind, given its latest row (or none). */
export function documentDisplayStatus(
  row: { status: string } | null | undefined,
): OwnerDocDisplayStatus {
  if (!row) return "not_uploaded";
  return row.status === "pending" || row.status === "approved" || row.status === "rejected"
    ? row.status
    : "not_uploaded";
}

export type ListingProgress =
  | "approved"
  | "rejected"
  | "waiting_for_documents"
  | "waiting_for_admin";

export const LISTING_PROGRESS_LABELS: Record<Exclude<ListingProgress, "rejected">, string> = {
  approved: "Approved",
  waiting_for_documents: "Waiting for documents",
  waiting_for_admin: "Waiting for admin",
};

/**
 * The per-listing line shown on My Slots. An already-approved listing stays approved
 * (0011 has no retroactive takedown); a rejected listing keeps its existing Rejected badge
 * and reason; otherwise the owner is missing approved documents or waiting on the admin.
 */
export function listingProgress(input: {
  approvalStatus: string | null | undefined;
  ownerVerified: boolean;
}): ListingProgress {
  if (input.approvalStatus === "approved") return "approved";
  if (input.approvalStatus === "rejected") return "rejected";
  return input.ownerVerified ? "waiting_for_admin" : "waiting_for_documents";
}

/** "02 Jan 2026, 15:30" in IST; "—" for a missing/unparseable timestamp. */
export function formatUploadedAt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
