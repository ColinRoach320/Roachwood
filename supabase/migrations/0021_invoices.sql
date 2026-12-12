-- Roachwood — invoices created from project lines.
--
-- Lines are copied at creation and are not edited afterward. The
-- existing jsonb line_items column stays filled so the current PDF
-- still renders. Status adds viewed, partially_paid, and void.
-- sales tax stays a percent copied from site settings, not a hard-coded rate.

alter table public.invoices drop constraint if exists invoices_status_check;
alter table public.invoices
  add constraint invoices_status_check
  check (status in (
    'draft', 'sent', 'viewed', 'partially_paid', 'paid', 'overdue', 'void'
  ));

alter table public.invoices add column if not exists kind text
  check (kind is null or kind in ('deposit', 'progress', 'final'));
alter table public.invoices add column if not exists public_token text;
alter table public.invoices add column if not exists sent_at timestamptz;
alter table public.invoices add column if not exists viewed_at timestamptz;
alter table public.invoices add column if not exists voided_at timestamptz;
alter table public.invoices add column if not exists reminder_count integer not null default 0;
alter table public.invoices add column if not exists last_reminded_at timestamptz;
alter table public.invoices add column if not exists lines_frozen boolean not null default false;

create unique index if not exists invoices_public_token_uidx
  on public.invoices (public_token)
  where public_token is not null;

create table if not exists public.invoice_line_items (
  id               uuid primary key default uuid_generate_v4(),
  invoice_id       uuid not null references public.invoices(id) on delete cascade,
  source_line_id   uuid references public.project_line_items(id) on delete set null,
  kind             text not null,
  description      text not null,
  quantity         numeric(12, 3) not null,
  unit_price_cents integer not null,
  taxable          boolean not null default true,
  position         integer not null default 0
);

create index if not exists invoice_line_items_invoice_idx
  on public.invoice_line_items (invoice_id);

alter table public.invoice_line_items enable row level security;

drop policy if exists "invoice_line_items admin all" on public.invoice_line_items;
create policy "invoice_line_items admin all"
  on public.invoice_line_items for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "invoice_line_items client read" on public.invoice_line_items;
create policy "invoice_line_items client read"
  on public.invoice_line_items for select
  using (
    exists (
      select 1
        from public.invoices i
        join public.jobs j on j.id = i.job_id
        join public.clients c on c.id = j.client_id
       where i.id = invoice_line_items.invoice_id
         and c.profile_id = auth.uid()
    )
  );
