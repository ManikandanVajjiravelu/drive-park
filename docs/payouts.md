# Host payouts

Status: design, not implemented. Companion to `docs/pricing.md` and `AGENTS.md` (money rules).

## The problem

Razorpay captures money into the Usop account. Nothing in the schema pays a host: there is no
payout ledger, no commission record and no settlement schedule. Today every host is paid by hand,
which caps supply and makes any "guaranteed monthly income" promise impossible to keep.

This is the foundation the other revenue features stand on, so it goes first.

## Principles

1. **Append-only.** `payouts` and `payout_lines` are never edited. Mistakes are corrected by a new
   reversal row, exactly like `refunds`.
2. **Earned ≠ collected.** A captured payment is not host money yet. It becomes earned only after
   the booking has ended and a holdback window has passed.
3. **A payout is a batch of lines for one host**, never a mutable "balance" column. The balance is
   derived.
4. **Negative balances are carried, not hidden.** A refund after payout creates a clawback line in
   the next batch; if there is no next batch, the host owes Usop.
5. **Commission, GST on commission and TDS are configuration**, not constants in code. Their
   treatment is an accountant decision (see open questions).

## Schema sketch (migration 0024)

```sql
create table public.payout_accounts (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  method text not null check (method in ('upi', 'bank')),
  beneficiary_name text not null,
  -- masked values only; never store full account numbers in the clear
  upi_id text,
  bank_last4 text,
  provider_fund_account_id text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'disabled')),
  created_at timestamptz not null default now(),
  verified_at timestamptz
);

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  period_start date not null,
  period_end date not null,
  gross_paise bigint not null,
  commission_paise bigint not null,
  commission_gst_paise bigint not null default 0,
  tds_paise bigint not null default 0,
  net_paise bigint not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'paid', 'failed', 'reversed', 'manual')),
  provider_ref text,
  failure_reason text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table public.payout_lines (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid references public.payouts(id) on delete cascade,
  owner_id uuid not null references auth.users(id),
  reservation_id uuid not null references public.reservations(id),
  payment_id uuid references public.payments(id),
  kind text not null check (kind in ('booking', 'extension', 'refund_clawback', 'adjustment')),
  gross_paise bigint not null,      -- negative for clawbacks
  commission_paise bigint not null default 0,
  eligible_at timestamptz not null, -- booking end + holdback
  created_at timestamptz not null default now(),
  unique (payment_id, kind)         -- a payment can never be paid twice
);
```

Derived views (not tables): `host_earnings` (per owner, per period) and
`host_available_balance` = earned − paid − clawbacks. The client reads the view; only the
service role writes the tables.

## Lifecycle

```
payment captured            -> payments row, no line yet
booking ends + 24h holdback -> payout_line eligible (kind booking/extension)
weekly batch (per owner)    -> payout pending -> provider transfer
provider webhook            -> paid (or failed -> retry next batch, funds stay owed)
refund after payout         -> refund_clawback line in the next batch
```

Period boundaries are IST dates. A minimum payout threshold (e.g. ₹100) avoids micro-transfers;
below it the amount rolls into the next batch.

## Refunds and clawbacks

`refundReservation()` already refunds to the source. A refund that lands after the host was paid
must not touch the old payout: write a `refund_clawback` line with a negative gross. If the host's
next batch cannot absorb it, the negative balance stays on the account.

## Access control

- Owners: `select` on their own `payout_accounts`, `payouts`, `payout_lines` and views.
- Admins (`is_privileged()`): `select` all; batch runs through a server function, not the client.
- Writes: `service_role` only. No client insert/update on any payout table.
- Provider webhook: `/api/public/payouts/webhook` with the existing internal-token pattern.

## Rollout (deliberately boring)

1. **Shadow ledger** — compute and display what each host would be paid; transfer nothing. One week
   of numbers against Razorpay settlements before anyone is paid by the system.
2. **Manual batch** — export a CSV, pay by UPI, mark `manual` with a reference. This is a legitimate
   end state for an early startup; it also validates the ledger.
3. **Automated** — Razorpay X fund accounts and transfers, webhook-driven, same ledger.

## Reconciliation and alerts

- Daily: Razorpay settlement report vs `payments` (captured/refunded); provider payout report vs
  `payouts`. Any mismatch over ₹1 pages a human.
- `unique (payment_id, kind)` plus `idempotency_key` make retries and duplicate webhooks harmless.
- Alert on: failed payouts older than 48h, negative balances, unverified payout accounts older than
  7 days, and a payout batch total that deviates >20 % from the trailing four-week average.

## Failure modes

| Case | Behaviour |
|---|---|
| Transfer fails | Retry next batch, max 3 attempts, then manual with an admin flag. |
| Account unverified / name mismatch | Block payouts, notify host, keep earning. |
| Refund after payout | Clawback line; never edit history. |
| Host account deleted | Funds held; admin resolution path. |
| Duplicate provider webhook | Ignored by idempotency key. |
| Slot archived mid-period | Already-earned lines still pay; future lines stop. |

## Open questions (accountant, before automation)

1. Take rate: flat 10 %? tiered by plan?
2. GST on commission (18 %) and whether the host issues a GST invoice to Usop.
3. TDS: 194-O (1 % e-commerce operator) vs another section; who files.
4. Payout cadence: weekly vs bi-weekly; holdback length (24h vs 48h).
5. Minimum payout and whether an owner can request an early payout.

## Metrics

Payout success rate, time-to-pay (capture → host receives), disputed/clawed-back amount, hosts with
a negative balance, and the share of GMV paid through the automated path.
