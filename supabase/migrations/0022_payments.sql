-- Manual payments. Card and ACH rows are written by the Stripe webhook.
-- Invoices that use draws keep the draw trigger as the balance source;
-- this table is the ledger for invoices without draws.

create table if not exists public.payments (
  id              uuid primary key default uuid_generate_v4(),
  invoice_id      uuid not null references public.invoices(id) on delete cascade,
  amount_cents    integer not null check (amount_cents > 0),
  refunded_cents  integer not null default 0 check (refunded_cents >= 0),
  method          text not null
                    check (method in ('check', 'cash', 'zelle', 'venmo', 'card', 'ach', 'other')),
  reference       text,
  received_on     date not null default current_date,
  stripe_payment_intent_id text,
  notes           text,
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (refunded_cents <= amount_cents)
);

create index if not exists payments_invoice_idx on public.payments (invoice_id);
create unique index if not exists payments_stripe_intent_uidx
  on public.payments (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

drop trigger if exists payments_touch on public.payments;
create trigger payments_touch
  before update on public.payments
  for each row execute procedure public.touch_updated_at();

alter table public.payments enable row level security;

drop policy if exists "payments admin all" on public.payments;
create policy "payments admin all"
  on public.payments for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "payments client read" on public.payments;
create policy "payments client read"
  on public.payments for select
  using (
    exists (
      select 1
        from public.invoices i
        join public.jobs j on j.id = i.job_id
        join public.clients c on c.id = j.client_id
       where i.id = payments.invoice_id
         and c.profile_id = auth.uid()
    )
  );
