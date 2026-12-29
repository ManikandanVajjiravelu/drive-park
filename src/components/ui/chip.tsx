import * as React from "react";

import { cn } from "@/lib/utils";

const chipVariants = {
  default: "bg-secondary text-secondary-foreground",
  accent: "bg-accent text-accent-foreground",
  outline: "border border-border bg-card text-foreground",
  success: "bg-success text-success-foreground",
} as const;

export type ChipVariant = keyof typeof chipVariants;

export interface ChipProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
}

/** Small rounded label matching the 003B spacing, radius and palette tokens. */
const Chip = React.forwardRef<HTMLSpanElement, ChipProps>(
  ({ className, variant = "default", ...props }, ref) => (
    <span
      ref={ref}
      className={cn(
        "inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-[var(--chip-px)] py-[var(--chip-py)] text-[11px] font-semibold leading-none",
        chipVariants[variant],
        className,
      )}
      {...props}
    />
  ),
);
Chip.displayName = "Chip";

export { Chip };
