import type { ReactNode } from "react";
import { AlertCircle, type LucideIcon } from "lucide-react";

/**
 * Shared async-state surfaces. One definition keeps the three account pages honest:
 * the same error card, the same empty-state rhythm, and the same token palette.
 */

export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message?: string | null;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-10 text-center"
    >
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
        <AlertCircle className="h-7 w-7" aria-hidden />
      </span>
      <h2 className="text-lg font-black tracking-tight">{title}</h2>
      {message ? (
        <p className="max-w-[22rem] text-sm leading-relaxed text-muted-foreground">{message}</p>
      ) : null}
      <button
        type="button"
        onClick={onRetry}
        className="pressable mt-1 min-h-11 rounded-xl bg-primary px-6 text-sm font-bold text-primary-foreground"
      >
        Retry
      </button>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className = "",
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center px-6 py-14 text-center ${className}`}>
      <span className="grid h-16 w-16 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Icon className="h-7 w-7" aria-hidden />
      </span>
      <h2 className="mt-4 text-xl font-black tracking-tight">{title}</h2>
      <p className="mt-1 max-w-[18rem] text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
