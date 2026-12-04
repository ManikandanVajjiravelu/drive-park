-- Owner demand view: "availability not updated in 30 days" needs to know when the host
-- last changed a slot's opening hours. created_at cannot answer that (the row is created
-- once and edited in place), so track the edit explicitly.
--
-- Advice only: no booking, pricing or availability rule reads this column.
ALTER TABLE public.slot_availability
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Backfill before the trigger exists, otherwise the backfill itself would stamp "now".
UPDATE public.slot_availability
   SET updated_at = created_at
 WHERE updated_at > created_at;

CREATE OR REPLACE FUNCTION public.touch_slot_availability_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.touch_slot_availability_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS touch_slot_availability_updated_at_trg ON public.slot_availability;
CREATE TRIGGER touch_slot_availability_updated_at_trg
  BEFORE UPDATE ON public.slot_availability
  FOR EACH ROW EXECUTE FUNCTION public.touch_slot_availability_updated_at();
