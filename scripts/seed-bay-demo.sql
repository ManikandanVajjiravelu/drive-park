-- Demo data for the cinema bay view. NOT a migration and NOT run automatically.
--
-- Usage (only against a test project):
--   node scripts/apply-sql.mjs scripts/seed-bay-demo.sql
--
-- Creates one lot owned by the first landowner profile and places 12 bays on a 3 x 4 grid
-- with the entrance on the left. Safe to re-run: a lot with the same name is reused and
-- existing bays at the same coordinates are skipped.
--
-- Slot approval: the slot guard forces approval_status = 'pending' for non-privileged
-- inserts, so approve the demo slots in the admin UI before they appear in search.

DO $$
DECLARE
  v_owner uuid;
  v_lot uuid;
  v_row int;
  v_col int;
BEGIN
  SELECT user_id INTO v_owner
  FROM public.profiles
  WHERE role = 'landowner'
  ORDER BY created_at
  LIMIT 1;

  IF v_owner IS NULL THEN
    RAISE NOTICE 'No landowner profile found; seed skipped.';
    RETURN;
  END IF;

  SELECT id INTO v_lot FROM public.parking_lots WHERE name = 'Demo: Cinema Bay Lot' LIMIT 1;

  IF v_lot IS NULL THEN
    INSERT INTO public.parking_lots (name, owner_id, lat, lng, tier, total_slots, layout)
    VALUES (
      'Demo: Cinema Bay Lot',
      v_owner,
      13.050000,
      80.282000,
      'T2',
      12,
      '{"rows":3,"cols":4,"entrance_side":"left","blocked":[]}'::jsonb
    )
    RETURNING id INTO v_lot;
  ELSE
    UPDATE public.parking_lots
    SET layout = '{"rows":3,"cols":4,"entrance_side":"left","blocked":[]}'::jsonb,
        total_slots = 12
    WHERE id = v_lot;
  END IF;

  FOR v_row IN 1..3 LOOP
    FOR v_col IN 1..4 LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.slots
        WHERE lot_id = v_lot AND bay_row = v_row AND bay_col = v_col
      ) THEN
        INSERT INTO public.slots (
          owner_id, name, approx_area, full_address, lat, lng,
          hourly_rate, daily_rate, monthly_rate,
          lot_id, bay_row, bay_col, bay_label,
          is_available, vehicle_type
        ) VALUES (
          v_owner,
          'Demo bay ' || chr(64 + v_row) || v_col,
          'Marina Beach, Chennai',
          'Demo lot, 1 Marina Road, Chennai 600005',
          13.050000 + (v_row * 0.0001),
          80.282000 + (v_col * 0.0001),
          60, 400, 6000,
          v_lot, v_row, v_col,
          chr(64 + v_row) || v_col,
          true, 'car'
        );
      END IF;
    END LOOP;
  END LOOP;

  RAISE NOTICE 'Demo bay lot ready: % (12 bays, pending approval)', v_lot;
END $$;
