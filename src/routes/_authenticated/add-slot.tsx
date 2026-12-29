import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { SlotForm } from "@/components/SlotForm";

export const Route = createFileRoute("/_authenticated/add-slot")({
  component: AddSlot,
});

function AddSlot() {
  const navigate = useNavigate();
  return (
    <div className="pb-8">
      <div className="bg-[var(--surface-dark)] text-white px-5 pt-8 pb-5 flex items-center gap-3">
        <button
          aria-label="Back to my slots"
          onClick={() => navigate({ to: "/my-slots" })}
          className="w-10 h-10 rounded-full bg-white/10 grid place-items-center"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-2xl font-black">Add a slot</h1>
      </div>
      <div className="mx-4 mt-4 rounded-2xl border border-border bg-card p-4 md:mx-8">
        <p className="flex items-center gap-2 text-sm font-bold">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden />
          List your space in two steps
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
          <li>
            <span className="font-semibold text-foreground">Add your space</span> — location, rates
            and photos.
          </li>
          <li>
            <span className="font-semibold text-foreground">Verify your documents</span> — after
            saving, upload your ID and ownership proof so Usop can approve the listing.
          </li>
        </ol>
      </div>
      <SlotForm mode={{ kind: "create" }} />
    </div>
  );
}
