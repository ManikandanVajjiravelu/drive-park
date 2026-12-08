# Monthly passes

Status: design. Companion to `docs/payouts.md` (a pass cannot be sold before hosts are paid reliably).

## The decision that matters

**A pass is a reservation, not a second inventory system.**

`reservations` already blocks a slot through its overlap guard, `quoteFromData()` already prices
`rate_type = 'monthly'` in 30-day blocks, and availability is derived from reservations. A separate
`monthly_passes` table that owns capacity would double-book against hourly reservations the first
time a pass is sold — the same parallel-inventory mistake that a separate bay table would have been.

So: a pass **is** a reservation with `rate_type = 'monthly'`, plus renewal metadata, plus (when the
lot has a bay grid) the specific bay as its slot.

## Schema (migration 0024 or 0025)

```sql
alter table public.reservations
  add column if not exists auto_renew boolean not null default false,
  add column if not exists mandate_id text,
  add column if not exists renewal_attempts integer not null default 0,
  add column if not exists renewed_from uuid references public.reservations(id);

-- optional, for the host dashboard
create index if not exists reservations_auto_renew_idx
  on public.reservations (slot_id, auto_renew) where auto_renew = true;
```

No new pricing logic: a pass of N months is `duration = N` with `rate_type = 'monthly'`, which the
existing quote and duration limits (1–12) already handle.

## Renewal — two versions, ship the boring one first

**v1 — manual renewal (2 days).** A "Renew" action on the reservation card copies the previous
window into the existing monthly booking flow. Reminders at T−3 days via the notification table and
the existing email path. No mandates, no auto-charge, no new failure modes. This is enough to learn
whether drivers actually renew.

**v2 — UPI AutoPay / Razorpay mandate.** At purchase, create a mandate and store `mandate_id`.
Charge at T−1:

- **success** → insert a `payments` row, set `pending_extension`, let `applyCapture()` extend
  `end_time`. Never move the end time before the money is captured — that rule already exists for
  extensions and must hold here too.
- **failure** → retry D+1 and D+3; grace of 3 days; then the pass expires and the slot is released.
  `renewal_attempts` records attempts; `auto_renew` turns off after the third failure.
- **mandate revoked** → notify the driver, `auto_renew = false`, keep the current term.

## Cancellation and refunds

- Before the term starts: existing `cancellationRefundShare()` policy applies.
- Mid-term: no automatic pro-rata in v1. Define one rule and apply it consistently (my suggestion:
  one month's notice, no refund for the current month).
- Auto-renew charge: refundable within a short window (RBI e-mandate rules) — confirm with the
  accountant before enabling v2.

## Inventory behaviour

- The pass reservation covers the whole term, so hourly search naturally excludes it; no new
  availability code.
- A bay-locked pass (lot has a parsed layout) ties the term to one bay; the cinema grid already
  renders other bays of the same lot as selectable — a passed bay must never appear selectable.
  That falls out of the same reservation overlap check, and should be verified in the two-browser
  test.
- If a host archives a slot mid-pass, the pass still runs: the host owes the remaining term.
  Blocking archival while an active pass exists is the safer v1 rule.

## Pricing and tax

- `monthly_rate × months`; optional discount ladder (3 months −5 %, 6 months −10 %).
- **GST is unresolved** (`src/lib/pricing.ts:28`: 18 % on hourly, none on daily/monthly). Selling
  passes at scale before an accountant confirms parking-service GST treatment builds a liability.
- Receipts per period; invoices are a prerequisite for B2B later.

## Host experience

- "Guaranteed ₹X/month" summary with the current occupant and the renewal date.
- Calendar of the term; a clear notice period to stop future renewals.
- Payout schedule link (see `docs/payouts.md`) — the guarantee is only as good as the payout.

## Driver experience

- "Book monthly" beside the hourly flow on the slot page, term selector 1–12, per-month price shown
  up front.
- After purchase: renewal date, auto-renew toggle, mandate status, and one place to cancel.

## Rollout

1. Manual monthly booking + Renew CTA + reminders (v1) — measure renewal intent.
2. Mandates (v2) once GST, e-mandate and refund rules are signed off.
3. Host guarantee dashboard, then B2B accounts on top of the same pass reservation.

## Open questions

1. Term alignment: rolling 30 days (recommended for v1) vs calendar month.
2. Mid-term cancellation policy and notice period.
3. GST treatment and invoicing.
4. Renewal price lock: fixed at purchase or repriced each term?
5. Bay-locked pass vs "any bay in this lot" pass.

## Metrics

Renewal rate, churn reason, occupancy of passed vs hourly bays, revenue per pass, and the share of
passes with a working mandate.
