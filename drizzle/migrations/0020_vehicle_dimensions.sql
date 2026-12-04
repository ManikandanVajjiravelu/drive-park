-- Optional vehicle dimensions so the booking screen can warn before a driver reserves a
-- space that cannot take their car. NULL means "not provided" and is never treated as a
-- zero-size vehicle; the comparison itself lives in src/lib/vehicle-fit.ts and is advisory.
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS height_cm smallint,
  ADD COLUMN IF NOT EXISTS width_cm smallint;

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS vehicles_height_cm_check,
  DROP CONSTRAINT IF EXISTS vehicles_width_cm_check;

ALTER TABLE public.vehicles
  ADD CONSTRAINT vehicles_height_cm_check
    CHECK (height_cm IS NULL OR (height_cm >= 50 AND height_cm <= 400)),
  ADD CONSTRAINT vehicles_width_cm_check
    CHECK (width_cm IS NULL OR (width_cm >= 50 AND width_cm <= 400));
