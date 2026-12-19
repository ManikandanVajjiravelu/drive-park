import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { ErrorState } from "@/components/ui/states";
import type { Database as AugmentedDatabase } from "@/types/supabase-augment";
import {
  OWNER_DOC_BUCKET,
  OWNER_DOC_FILE_ERRORS,
  OWNER_DOC_KINDS,
  OWNER_DOC_KIND_LABELS,
  OWNER_DOC_MAX_BYTES,
  OWNER_DOC_STATUS_LABELS,
  OWNER_DOC_UPLOAD_ACCEPT,
  canUploadDocument,
  checkOwnerDocumentFile,
  documentDisplayStatus,
  formatUploadedAt,
  latestDocuments,
  ownerDocumentPath,
  type OwnerDocDisplayStatus,
  type OwnerDocKind,
} from "@/lib/owner-verification";

export const Route = createFileRoute("/_authenticated/verification")({
  head: () => ({
    meta: [
      { title: "Host verification · Usop" },
      {
        name: "description",
        content: "Upload your ID proof and ownership proof so Usop can verify your spaces.",
      },
    ],
  }),
  component: Verification,
});

const augDb = supabase as unknown as SupabaseClient<AugmentedDatabase>;

type OwnerDocRow = {
  id: string;
  kind: OwnerDocKind;
  status: string;
  note: string | null;
  created_at: string;
  storage_path: string;
};

function Verification() {
  const qc = useQueryClient();
  const [busyKind, setBusyKind] = useState<OwnerDocKind | null>(null);
  const [errors, setErrors] = useState<Partial<Record<OwnerDocKind, string>>>({});

  const docsQuery = useQuery({
    queryKey: ["owner-documents", "mine"],
    queryFn: async (): Promise<OwnerDocRow[]> => {
      const { data, error } = await augDb
        .from("owner_documents")
        .select("id, kind, status, note, created_at, storage_path")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (error) throw error;
      return (data ?? []) as OwnerDocRow[];
    },
    retry: false,
  });

  // Same key as My Slots so an upload invalidates the banner there too.
  const verificationQuery = useQuery({
    queryKey: ["my-verification"],
    queryFn: async () => {
      const { data, error } = await augDb.rpc("my_verification_status");
      if (error) throw error;
      return data;
    },
    retry: false,
  });

  const latest = useMemo(() => latestDocuments(docsQuery.data ?? []), [docsQuery.data]);
  const verified = verificationQuery.data?.verified;

  async function upload(kind: OwnerDocKind, file: File | null) {
    if (!file || busyKind) return;
    const check = checkOwnerDocumentFile(file);
    if (!check.ok) {
      setErrors((prev) => ({ ...prev, [kind]: OWNER_DOC_FILE_ERRORS[check.reason] }));
      toast.error(OWNER_DOC_FILE_ERRORS[check.reason]);
      return;
    }
    setErrors((prev) => ({ ...prev, [kind]: undefined }));
    setBusyKind(kind);

    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      const user = userData?.user;
      if (userError || !user) {
        const message = "You need to be signed in to upload a document.";
        setErrors((prev) => ({ ...prev, [kind]: message }));
        toast.error(message);
        return;
      }

      const path = ownerDocumentPath(user.id, crypto.randomUUID(), check.ext);
      const { error: uploadError } = await supabase.storage
        .from(OWNER_DOC_BUCKET)
        .upload(path, file, { contentType: check.mime, upsert: false });
      if (uploadError) {
        const message = "Upload failed. Please try again.";
        setErrors((prev) => ({ ...prev, [kind]: message }));
        toast.error(message);
        return;
      }

      const { error: insertError } = await augDb.from("owner_documents").insert({
        owner_id: user.id,
        kind,
        storage_path: path,
      });
      if (insertError) {
        // Best effort only: 0011 grants no owner DELETE policy, so this remove may be
        // denied. Ignore the cleanup failure and surface the insert error instead; the
        // orphan object is unreferenced in the private bucket.
        try {
          await supabase.storage.from(OWNER_DOC_BUCKET).remove([path]);
        } catch {
          // expected when RLS denies the delete; nothing useful to do here
        }
        const message = `Couldn't save your document: ${insertError.message}`;
        setErrors((prev) => ({ ...prev, [kind]: message }));
        toast.error(message);
        return;
      }

      toast.success("Document uploaded. It's waiting for admin review.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["owner-documents"] }),
        qc.invalidateQueries({ queryKey: ["my-verification"] }),
      ]);
    } catch {
      const message = "Upload failed. Please try again.";
      setErrors((prev) => ({ ...prev, [kind]: message }));
      toast.error(message);
    } finally {
      setBusyKind(null);
    }
  }

  return (
    <div className="pb-24">
      <header className="bg-[var(--surface-dark)] px-5 pb-5 pt-8 text-white">
        <Link to="/my-slots" className="text-xs text-white/60">
          ← Back to My Slots
        </Link>
        <h1 className="mt-2 text-2xl font-black tracking-tight">Verification</h1>
        <p className="mt-1 text-xs text-white/70">
          Two documents are needed before a space can be approved.
        </p>
      </header>

      {docsQuery.isLoading ? (
        <div className="px-4 py-6 text-sm text-muted-foreground">Loading your verification…</div>
      ) : docsQuery.isError ? (
        <div className="px-4 py-6">
          <ErrorState
            title="Couldn't load your verification"
            message={docsQuery.error instanceof Error ? docsQuery.error.message : null}
            onRetry={() => docsQuery.refetch()}
          />
        </div>
      ) : (
        <div className="space-y-4 px-4 py-4">
          <section className="rounded-2xl border border-border bg-card p-4 text-card-foreground">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-bold">
                  Only Usop admins can see these files. We use them only to verify you own this
                  space.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Both an approved ID proof and an approved ownership proof are required before a
                  space can be approved.
                </p>
                {verified === true && (
                  <span className="mt-2 inline-flex rounded-full bg-success px-3 py-1 text-xs font-bold text-success-foreground">
                    Verified
                  </span>
                )}
                {verified === false && (
                  <span className="mt-2 inline-flex rounded-full bg-muted px-3 py-1 text-xs font-bold text-muted-foreground">
                    Not verified yet
                  </span>
                )}
              </div>
            </div>
          </section>

          {OWNER_DOC_KINDS.map((kind) => {
            const row = latest[kind];
            const status = documentDisplayStatus(row);
            const canUpload = canUploadDocument(status);
            return (
              <section
                key={kind}
                aria-labelledby={`owner-doc-${kind}-title`}
                className="rounded-2xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 id={`owner-doc-${kind}-title`} className="font-bold">
                      {OWNER_DOC_KIND_LABELS[kind]}
                    </h2>
                    {row && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Uploaded {formatUploadedAt(row.created_at)}
                      </p>
                    )}
                  </div>
                  <StatusPill status={status} />
                </div>

                {status === "pending" && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Waiting for a Usop admin to review this file.
                  </p>
                )}
                {status === "approved" && (
                  <p className="mt-2 text-xs text-muted-foreground">Approved. No action needed.</p>
                )}
                {status === "rejected" && (
                  <p className="mt-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
                    <span className="font-bold text-destructive">Admin note: </span>
                    {row?.note?.trim() ? row.note : "No reason was given. Upload a corrected file."}
                  </p>
                )}

                {canUpload && (
                  <div className="mt-3">
                    <label
                      htmlFor={`owner-doc-${kind}-file`}
                      className="block text-xs font-semibold text-muted-foreground"
                    >
                      {status === "rejected" ? "Upload a new file" : "Upload a file"}
                    </label>
                    <input
                      id={`owner-doc-${kind}-file`}
                      type="file"
                      accept={OWNER_DOC_UPLOAD_ACCEPT}
                      disabled={busyKind !== null}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.target.value = "";
                        void upload(kind, file);
                      }}
                      className="mt-1 block w-full text-xs text-muted-foreground file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-primary file:px-4 file:text-xs file:font-bold file:text-primary-foreground disabled:opacity-60"
                    />
                    {busyKind === kind && (
                      <p className="mt-1 text-xs text-muted-foreground">Uploading…</p>
                    )}
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      PDF, JPG or PNG · up to {Math.round(OWNER_DOC_MAX_BYTES / (1024 * 1024))} MB.
                    </p>
                  </div>
                )}

                {errors[kind] && (
                  <p role="alert" className="mt-2 text-xs text-destructive">
                    {errors[kind]}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: OwnerDocDisplayStatus }) {
  const styles: Record<OwnerDocDisplayStatus, string> = {
    not_uploaded: "bg-muted text-muted-foreground",
    pending: "bg-accent text-accent-foreground",
    approved: "bg-success text-success-foreground",
    rejected: "bg-destructive text-destructive-foreground",
  };
  return (
    <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${styles[status]}`}>
      {OWNER_DOC_STATUS_LABELS[status]}
    </span>
  );
}
