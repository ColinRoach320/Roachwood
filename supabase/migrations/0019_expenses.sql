-- Roachwood — expense tracking for the operations API.
--
-- Overhead expenses no longer require a job. Categories match the shop
-- list and the old materials/labor/subcontractor/equipment/other values
-- stay valid so existing rows do not fail this migration. The form only
-- offers the Notion labels. needs_review marks a Notion row whose
-- category was retired or unknown; category is left null.
-- Receipts live in the private receipts bucket. Deletes are soft.
-- Notion imports are deduped by external_key and bounded by a
-- cutoff date so rows entered in the app after the cutoff are not
-- imported again.

alter table public.expenses alter column job_id drop not null;

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses
  add constraint expenses_category_check
  check (
    category is null or category in (
      'materials', 'tools', 'fuel', 'subcontractor',
      'uniform_apparel', 'ppe', 'office_overhead',
      'labor', 'equipment', 'other'
    )
  );

alter table public.expenses add column if not exists vendor_key text;
alter table public.expenses drop constraint if exists expenses_vendor_key_check;
alter table public.expenses
  add constraint expenses_vendor_key_check
  check (
    vendor_key is null or vendor_key in (
      'home_depot', 'lowes', 'rockler', 'amazon', 'other'
    )
  );

alter table public.expenses add column if not exists receipt_path text;
alter table public.expenses add column if not exists deleted_at timestamptz;
alter table public.expenses add column if not exists updated_at timestamptz not null default now();
alter table public.expenses add column if not exists external_key text;
alter table public.expenses add column if not exists needs_review boolean not null default false;
alter table public.expenses add column if not exists source_category text;

create unique index if not exists expenses_external_key_uidx
  on public.expenses (external_key)
  where external_key is not null and deleted_at is null;

create index if not exists expenses_active_date_idx
  on public.expenses (date)
  where deleted_at is null;

drop trigger if exists expenses_touch_updated_at on public.expenses;
create trigger expenses_touch_updated_at
  before update on public.expenses
  for each row execute procedure public.touch_updated_at();

create table if not exists public.expense_imports (
  id              uuid primary key default uuid_generate_v4(),
  source          text not null default 'notion',
  filename        text,
  cutoff_date     date not null,
  dry_run         boolean not null default false,
  imported_count  integer not null default 0,
  skipped_count   integer not null default 0,
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);

alter table public.expense_imports enable row level security;

drop policy if exists "expense_imports admin all" on public.expense_imports;
create policy "expense_imports admin all"
  on public.expense_imports for all
  using (public.is_admin())
  with check (public.is_admin());

alter table public.expenses add column if not exists import_batch_id uuid;

do $$
begin
  alter table public.expenses
    add constraint expenses_import_batch_fk
    foreign key (import_batch_id) references public.expense_imports(id) on delete set null;
exception
  when duplicate_object then null;
end $$;

insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;
