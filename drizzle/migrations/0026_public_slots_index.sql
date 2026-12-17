-- Public listing index for the signed-out map (S3 public-slots query).
--
-- public-slots.server.ts filters with
--   approval_status = 'approved' AND archived = false AND is_available = true
-- plus, when the caller has a point, a 30 km bounding box on public_lat/public_lng
-- and orders by distance in the app; without a point it orders by rating DESC, id
-- and limits. The leading three equality columns match the visibility filters, the
-- trailing two serve the bounding-box range scan. The no-point ordering (rating, id)
-- is not covered by this index: it still narrows the candidate rows before the sort.
--
-- Plain CREATE INDEX (not CONCURRENTLY): scripts/apply-sql.mjs runs each file as one
-- implicit transaction, where CONCURRENTLY is not allowed, and public.slots is small.
-- Additive and safe to run twice.
create index if not exists slots_public_listing_idx
  on public.slots (approval_status, archived, is_available, public_lat, public_lng);
