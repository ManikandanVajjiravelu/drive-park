/**
 * Sticky checkout bar for the slot detail screen.
 *
 * Presentational only: the caller owns the price, the disabled reason and the action. It is
 * pinned to the viewport bottom and the detail route hides BottomTabs (both reference apps
 * treat checkout as its own screen), so nothing is stacked behind it.
 */
export type StickyCheckoutBarProps = {
  /** Rupees, already GST-inclusive — the same number the breakdown card shows. */
  total: number;
  busy: boolean;
  /** True when the caller cannot reserve yet (invalid duration, hours, price not ready). */
  disabled: boolean;
  /** One line explaining `disabled`, shown under the price. */
  reason?: string | null;
  onReserve: () => void;
  className?: string;
};

export function StickyCheckoutBar({
  total,
  busy,
  disabled,
  reason,
  onReserve,
  className,
}: StickyCheckoutBarProps) {
  const blocked = disabled || busy;

  return (
    <div
      role="region"
      aria-label="Checkout"
      className={[
        "fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md border-t border-border",
        "bg-background/90 backdrop-blur-md",
        "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        // Desktop: a floating pill centred in the content column (right of the rail).
        "lg:bottom-6 lg:left-[calc(50%+var(--sidebar-w)/2)] lg:right-auto lg:mx-0",
        "lg:w-[min(42rem,calc(100vw-var(--sidebar-w)-4rem))] lg:max-w-2xl lg:-translate-x-1/2",
        "lg:rounded-full lg:border lg:bg-background/95 lg:px-5 lg:pb-3 lg:pt-3 lg:shadow-2xl",
        className ?? "",
      ].join(" ")}
    >
      <div className="flex items-center gap-3 px-4 pt-3 lg:px-2 lg:pt-0">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Total
          </div>
          <div className="text-xl font-black tabular-nums">₹{total}</div>
          {blocked && reason && (
            <div className="max-w-[11rem] truncate text-[10px] text-muted-foreground">{reason}</div>
          )}
        </div>
        <button
          type="button"
          onClick={onReserve}
          disabled={blocked}
          className="ml-auto min-h-12 flex-1 rounded-2xl bg-primary px-4 font-bold text-primary-foreground disabled:opacity-60 lg:rounded-full"
        >
          {busy ? "…" : "Reserve now"}
        </button>
      </div>
    </div>
  );
}
