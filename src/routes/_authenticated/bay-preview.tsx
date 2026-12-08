import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BayGrid } from "@/components/BayGrid";
import type { BayInput } from "@/lib/bay-layout";
import type { LotLayout } from "@/types/supabase-augment";

export const Route = createFileRoute("/_authenticated/bay-preview")({
  component: BayPreview,
});

/**
 * Temporary preview for the cinema bay grid (Phase 2). No data layer, no booking:
 * three sample lots exist purely so the component can be judged on a phone and a desktop
 * before Phase 3 wires it to parking_lots.layout and slot coordinates.
 */
function BayPreview() {
  return (
    <div className="space-y-6 p-4 lg:mx-auto lg:max-w-5xl lg:p-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-black">Bay map preview</h1>
        <p className="text-sm text-muted-foreground">
          Sample lots for the cinema-style picker. Tap a green bay to select it; tap it again to
          deselect. Nothing here is booked.
        </p>
      </header>

      <Demo
        title="Marina Underground · 5 × 15"
        note="Entrance at the top, three bays unassigned, a few occupied."
        layout={{ rows: 5, cols: 15, entrance_side: "top" }}
        bays={makeBays("A", 5, 15, {
          skip: (row, col) => row >= 4 && col >= 14,
          occupied: (row, col) => (row * col) % 7 === 0,
        })}
      />

      <Demo
        title="T. Nagar Rooftop · 4 × 8"
        note="Entrance on the left, last four bays not yet mapped."
        layout={{ rows: 4, cols: 8, entrance_side: "left" }}
        bays={makeBays("B", 4, 8, {
          skip: (_row, col) => col >= 7,
          occupied: (row, col) => row === 2 && col <= 3,
        })}
      />

      <Demo
        title="Anna Nagar Mall · 5 × 10 with pillars"
        note="Entrance at the bottom; blocked cells are structural, not bookable."
        layout={{
          rows: 5,
          cols: 10,
          entrance_side: "bottom",
          blocked: [
            [2, 3],
            [2, 4],
            [4, 7],
            [5, 1],
          ],
        }}
        bays={makeBays("C", 5, 10, {
          skip: (row, col) => (row === 2 && (col === 3 || col === 4)) || (row === 4 && col === 7),
          occupied: (row, col) => (row + col) % 6 === 0,
        })}
      />
    </div>
  );
}

function Demo({
  title,
  note,
  layout,
  bays,
}: {
  title: string;
  note: string;
  layout: LotLayout;
  bays: BayInput[];
}) {
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 lg:p-6">
      <div className="space-y-0.5">
        <h2 className="text-sm font-bold">{title}</h2>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      <BayGrid
        layout={layout}
        bays={bays}
        selectedSlotId={selected}
        onSelectSlot={(id) => setSelected((current) => (current === id ? null : id))}
      />
    </section>
  );
}

/**
 * Deterministic sample bays: ids stay stable across renders so selection does not jump.
 */
function makeBays(
  prefix: string,
  rows: number,
  cols: number,
  options: {
    skip?: (row: number, col: number) => boolean;
    occupied?: (row: number, col: number) => boolean;
  },
): BayInput[] {
  const bays: BayInput[] = [];
  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      if (options.skip?.(row, col)) continue;
      const occupied = options.occupied?.(row, col) ?? false;
      bays.push({
        id: `${prefix}-${row}-${col}`,
        bay_row: row,
        bay_col: col,
        bay_label: `${prefix}${(row - 1) * cols + col}`,
        status: occupied ? "full" : "open",
        is_available: !occupied,
      });
    }
  }
  return bays;
}
