import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { AdminSection, AdminCard, AdminButton, Pill } from "@/components/admin/AdminUI";
import type { Database as AugmentedDatabase } from "@/types/supabase-augment";
import {
  OWNER_DOC_BUCKET,
  OWNER_DOC_KIND_LABELS,
  OWNER_DOC_NOTE_MAX,
  formatUploadedAt,
  type OwnerDocKind,
} from "@/lib/owner-verification";

export const Route = createFileRoute("/_authenticated/admin/documents")({
  head: () => ({
    meta: [
      { title: "Host documents · Usop admin" },
      {
        name: "description",
        content: "Review host ID and ownership documents before a space can be approved.",
      },
    ],
  }),
  component: AdminDocuments,
});

const augDb = supabase as unknown as SupabaseClient<AugmentedDatabase>;

type PendingDoc = {
  id: string;
  owner_id: string;
  kind: OwnerDocKind;
  storage_path: string;
  created_at: string;
};

function AdminDocuments() {
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const docsQuery = useQuery({
    queryKey: ["admin-documents"],
    queryFn: async (): Promise<PendingDoc[]> => {
      const { data, error } = await augDb
        .from("owner_documents")
        .select("id, owner_id, kind, storage_path, created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as PendingDoc[];
    },
    retry: false,
  });

  const ownerIds = [...new Set((docsQuery.data ?? []).map((d) => d.owner_id))];
  const namesQuery = useQuery({
    queryKey: ["admin-document-owners", ownerIds],
    enabled: ownerIds.length > 0,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("user_id, name")
        .in("user_id", ownerIds);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((p) => [p.user_id, p.name ?? ""] as const));
    },
    retry: false,
  });

  async function openDocument(row: PendingDoc) {
    try {
      const { data, error } = await supabase.storage
        .from(OWNER_DOC_BUCKET)
        .createSignedUrl(row.storage_path, 60);
      if (error || !data?.signedUrl) {
        toast.error("Couldn't open this document. Please try again.");
        return;
      }
      // The signed URL lives only inside this handler for its 60-second life: it is never
      // put in state, cache, storage or logs.
      const link = document.createElement("a");
      link.href = data.signedUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      toast.error("Couldn't open this document. Please try again.");
    }
  }

  async function decide(row: PendingDoc, decision: "approved" | "rejected") {
    if (busyId) return;
    let note: string | null = null;
    if (decision === "rejected") {
      const raw = (notes[row.id] ?? "").trim();
      if (!raw) {
        toast.error("Add a note explaining why the document was rejected.");
        return;
      }
      if (raw.length > OWNER_DOC_NOTE_MAX) {
        toast.error(`Keep the note under ${OWNER_DOC_NOTE_MAX} characters.`);
        return;
      }
      note = raw;
    }
    setBusyId(row.id);
    try {
      // Only status and note are sent; the 0011 guard trigger sets reviewed_by/reviewed_at.
      const { error } = await augDb
        .from("owner_documents")
        .update({ status: decision, note })
        .eq("id", row.id);
      if (error) {
        toast.error(error.message || "Couldn't update this document.");
        return;
      }
      toast.success(decision === "approved" ? "Document approved" : "Document rejected");
      setRejectingId(null);
      setNotes((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-documents"] }),
        qc.invalidateQueries({ queryKey: ["admin-overview"] }),
      ]);
    } finally {
      setBusyId(null);
    }
  }

  if (docsQuery.isLoading) {
    return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  }

  if (docsQuery.isError) {
    return (
      <AdminSection title="Host documents">
        <AdminCard>
          <p className="text-sm text-destructive">Couldn't load host documents.</p>
          <div className="mt-3">
            <AdminButton variant="ghost" onClick={() => docsQuery.refetch()}>
              Try again
            </AdminButton>
          </div>
        </AdminCard>
      </AdminSection>
    );
  }

  const docs = docsQuery.data ?? [];
  return (
    <AdminSection title={`Host documents (${docs.length})`}>
      {docs.length === 0 ? (
        <AdminCard>
          <p className="text-sm text-muted-foreground">No documents waiting for review.</p>
        </AdminCard>
      ) : (
        docs.map((row) => (
          <AdminCard key={row.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-bold">
                    {namesQuery.data?.[row.owner_id] || "Owner"}
                  </span>
                  <Pill>{OWNER_DOC_KIND_LABELS[row.kind] ?? row.kind}</Pill>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Uploaded {formatUploadedAt(row.created_at)}
                </div>
              </div>
              <AdminButton
                variant="ghost"
                onClick={() => void openDocument(row)}
                disabled={busyId === row.id}
              >
                Open
              </AdminButton>
            </div>

            {rejectingId === row.id ? (
              <div className="mt-3 space-y-2">
                <label
                  htmlFor={`reject-note-${row.id}`}
                  className="block text-xs font-semibold text-muted-foreground"
                >
                  Reason for rejection (shown to the host)
                </label>
                <textarea
                  id={`reject-note-${row.id}`}
                  value={notes[row.id] ?? ""}
                  rows={3}
                  maxLength={OWNER_DOC_NOTE_MAX}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                  placeholder="e.g. The ID photo is blurred. Upload a clearer photo."
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <AdminButton
                    variant="danger"
                    onClick={() => void decide(row, "rejected")}
                    disabled={busyId === row.id || !(notes[row.id] ?? "").trim()}
                  >
                    {busyId === row.id ? "Saving…" : "Reject document"}
                  </AdminButton>
                  <AdminButton
                    variant="ghost"
                    onClick={() => {
                      setRejectingId(null);
                      setNotes((prev) => {
                        const next = { ...prev };
                        delete next[row.id];
                        return next;
                      });
                    }}
                    disabled={busyId === row.id}
                  >
                    Cancel
                  </AdminButton>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <AdminButton
                  onClick={() => void decide(row, "approved")}
                  disabled={busyId === row.id}
                >
                  {busyId === row.id ? "Saving…" : "Approve"}
                </AdminButton>
                <AdminButton
                  variant="ghost"
                  onClick={() => setRejectingId(row.id)}
                  disabled={busyId === row.id}
                >
                  Reject…
                </AdminButton>
              </div>
            )}
          </AdminCard>
        ))
      )}
    </AdminSection>
  );
}
