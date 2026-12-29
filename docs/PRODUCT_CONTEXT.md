# Product context — STUB, NOT AUTHORED

> **This file is a placeholder.** It exists only because `docs/usop-map-playbook.md`
> says to read it. No product context has been written yet, and nothing below is a
> requirement. Do not derive plans, copy or priorities from this file.

## Status

- Owner: _unassigned_
- Written: no
- Last reviewed: never

## What belongs here

Real content only, added by the product owner:

- Who the driver is, and who the landowner is.
- Which city/market this is being built for, and what the competing options are.
- What "success" means in numbers (searches, bookings, paid bookings, repeat drivers).
- What the product deliberately does not do.
- Any pricing, GST, payout or liability position that has been decided by a
  qualified person, with the date and who decided it.

## Known repo constraints (sourced, not invented)

These are copied from `AGENTS.md` and are the only product-adjacent facts currently
written down anywhere:

- Exact slot coordinates and full addresses are private until a booking is fully paid;
  clients otherwise see an approximate point and an approximate area.
- Reservations are created, extended, ended and cancelled through one server module;
  clients never send prices.
- Unpaid bookings expire after 15 minutes, applied lazily rather than by a cron.
- Refunds go through one idempotent path so a double refund cannot happen.

Fill this file in before any task that needs a product judgement (copy, pricing,
targets, market priority). Until then, treat product questions as open.
