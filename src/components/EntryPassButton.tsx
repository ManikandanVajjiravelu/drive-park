import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { QRCodeSVG } from "qrcode.react";
import { QrCode, X } from "lucide-react";
import { getScanPass } from "@/lib/scan.functions";
import { scanPassUrl } from "@/lib/scan-pass";

/**
 * The driver's entry pass, fetched only when opened. Lazy on purpose: the pass is signed per
 * request and a booking list should not pay for that, or for a QR bitmap, up front.
 */
export function EntryPassButton({
  reservationId,
  className,
}: {
  reservationId: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const getPass = useServerFn(getScanPass);
  const pass = useQuery({
    queryKey: ["scan-pass", reservationId],
    queryFn: () => getPass({ data: { reservationId } }),
    enabled: open,
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ??
          "rounded-xl border border-border py-2 text-xs font-semibold flex items-center justify-center gap-1"
        }
      >
        <QrCode className="w-3.5 h-3.5" aria-hidden />
        Entry pass
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Entry pass"
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-xs rounded-2xl bg-card p-4 text-center shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black">Entry pass</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close entry pass"
                className="grid h-9 w-9 place-items-center rounded-full bg-muted"
                autoFocus
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {pass.isLoading && (
              <div className="mt-4 h-48 animate-pulse rounded-xl bg-muted" aria-hidden />
            )}

            {pass.isError && (
              <p role="alert" className="mt-4 text-xs text-destructive">
                {(pass.error as Error)?.message ?? "Could not load the entry pass."}
              </p>
            )}

            {pass.data && (
              <>
                <div className="mt-3 inline-block rounded-xl bg-white p-3">
                  <QRCodeSVG value={scanPassUrl(pass.data.token, origin)} size={196} />
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Show this to security at the gate. It stops working at{" "}
                  {new Date(pass.data.expiresAt).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })}{" "}
                  IST.
                </p>
              </>
            )}

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-4 w-full rounded-xl bg-muted py-2 text-xs font-semibold"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
