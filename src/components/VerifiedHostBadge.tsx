import { BadgeCheck } from "lucide-react";
import { verifiedHostFlag } from "@/lib/public-slots";

/**
 * The one public trust signal: shown only when the owner's latest id_proof and latest
 * ownership_proof are both approved (server-computed `verifiedHost`). Anything other than
 * a strict boolean true renders nothing, so the badge can never appear on a guess.
 */
export function VerifiedHostBadge({
  verifiedHost,
  className = "",
}: {
  verifiedHost?: unknown;
  className?: string;
}) {
  if (!verifiedHostFlag(verifiedHost)) return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-success px-2 py-0.5 text-[10px] font-black text-success-foreground ${className}`}
    >
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
      Verified host
    </span>
  );
}
