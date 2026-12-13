// Server-only: the public slot list. Reads with the service-role client, exactly like
// the public window search, so no database policy or column grant is added or needed.
// The projection in ./public-slots.ts is the only thing between the table and a guest.
import { fetchAllPages } from "./search.server";
import {
  PUBLIC_SLOT_COLUMNS,
  toPublicSlot,
  type PublicSlot,
  type PublicSlotRow,
} from "./public-slots";

// The service-role client is deliberately loose at this boundary; the projection in
// ./public-slots.ts, not this type, is what constrains what leaves the server.
type SlotsDb = {
  from: (table: "slots") => any;
};

export async function listPublicSlots(db: SlotsDb): Promise<PublicSlot[]> {
  const rows = await fetchAllPages<PublicSlotRow>(() =>
    db.from("slots").select(PUBLIC_SLOT_COLUMNS).order("id"),
  );

  const out: PublicSlot[] = [];
  for (const row of rows) {
    const mapped = toPublicSlot(row);
    if (mapped) out.push(mapped);
  }
  return out;
}
