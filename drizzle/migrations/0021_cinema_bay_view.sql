-- Cinema-style bay view (Phase 1 of the feature).
--
-- A parking lot can describe a 2D grid of bays, and each slot carries its position
-- in that grid so the driver UI can render the "cinema seat picker" in Phase 2.
-- Purely additive and nullable: existing flat lists, bookings, pricing and availability
-- are untouched. No code reads these columns yet.
--
--   slots.bay_row / slots.bay_col : 1-based grid coordinates; NULL = slot is not on a grid
--   slots.bay_label               : optional human label drawn on the bay (e.g. "A4")
--   parking_lots.layout           : the grid definition
--                                   { rows, cols, entrance_side, blocked?: [row,col][] }
--                                   NULL = lot has no grid (flat list)

ALTER TABLE public.slots
  ADD COLUMN IF NOT EXISTS bay_row   smallint,
  ADD COLUMN IF NOT EXISTS bay_col   smallint,
  ADD COLUMN IF NOT EXISTS bay_label text;

ALTER TABLE public.parking_lots
  ADD COLUMN IF NOT EXISTS layout jsonb;

COMMENT ON COLUMN public.slots.bay_row IS
  '1-based grid row within the lot layout; NULL = slot is not placed on a grid.';
COMMENT ON COLUMN public.slots.bay_col IS
  '1-based grid column within the lot layout; NULL = slot is not placed on a grid.';
COMMENT ON COLUMN public.slots.bay_label IS
  'Optional display label for the bay in the cinema-style view, e.g. "A4".';
COMMENT ON COLUMN public.parking_lots.layout IS
  'Cinema-style grid: { rows:int, cols:int, entrance_side:top|bottom|left|right, blocked?:[row,col][] }. NULL = flat list.';

-- Row/col must be provided together and be positive (both NULL = not on a grid).
ALTER TABLE public.slots
  DROP CONSTRAINT IF EXISTS slots_bay_coords_check,
  ADD CONSTRAINT slots_bay_coords_check
    CHECK ((bay_row IS NULL AND bay_col IS NULL) OR (bay_row >= 1 AND bay_col >= 1));

-- No two slots may claim the same grid cell within a lot.
CREATE UNIQUE INDEX IF NOT EXISTS slots_lot_bay_unique
  ON public.slots (lot_id, bay_row, bay_col)
  WHERE lot_id IS NOT NULL AND bay_row IS NOT NULL AND bay_col IS NOT NULL;
