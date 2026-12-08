-- Defensive creation of parking_lots for environments that only run drizzle migrations.
--
-- The table's canonical creation lives in supabase/migrations/20260728163524_*.sql, so a
-- project built from both histories already has it and every statement here is a no-op.
-- A project built from drizzle/migrations alone would otherwise fail at 0021, which alters
-- a table this history never created.
--
-- Grants, RLS and policies are included because a table created here would otherwise be
-- unusable by the app (and unguarded if a later migration granted access without RLS).

CREATE TABLE IF NOT EXISTS public.parking_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  tier text NOT NULL DEFAULT 'T1',
  total_slots integer NOT NULL DEFAULT 0,
  occupied_slots integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.parking_lots ADD COLUMN IF NOT EXISTS layout jsonb;

-- Parity with the canonical creation; all statements are idempotent.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.parking_lots TO authenticated;
GRANT ALL ON public.parking_lots TO service_role;
ALTER TABLE public.parking_lots ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'parking_lots'
      AND policyname = 'lots readable by authenticated'
  ) THEN
    CREATE POLICY "lots readable by authenticated" ON public.parking_lots
      FOR SELECT TO authenticated USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'parking_lots'
      AND policyname = 'lots insert own'
  ) THEN
    CREATE POLICY "lots insert own" ON public.parking_lots
      FOR INSERT TO authenticated WITH CHECK (auth.uid() = owner_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'parking_lots'
      AND policyname = 'lots update own'
  ) THEN
    CREATE POLICY "lots update own" ON public.parking_lots
      FOR UPDATE TO authenticated
      USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'parking_lots'
      AND policyname = 'lots delete own'
  ) THEN
    CREATE POLICY "lots delete own" ON public.parking_lots
      FOR DELETE TO authenticated USING (auth.uid() = owner_id);
  END IF;
END $$;
