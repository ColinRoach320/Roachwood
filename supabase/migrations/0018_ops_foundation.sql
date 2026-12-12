-- Roachwood — operations foundation.
--
-- Adds the owner role, persisted website inquiries, idempotency keys,
-- inquiry rate limits, a configurable sales-tax percent, and a version
-- column on the records the operations API will update.
--
-- Safe to re-run. Does not change existing money columns: those stay
-- numeric dollars so the workshop screens keep working. The API speaks
-- integer cents and converts at the boundary.

-- ------------------------------------------------------------
-- owner role
-- ------------------------------------------------------------
alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('owner', 'admin', 'super_admin', 'staff', 'client'));

-- Owners are business operators. Existing admin policies key off
-- is_admin(), so include owner here rather than rewriting every policy.
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('owner', 'admin', 'super_admin')
  );
$$;

create or replace function public.is_owner()
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner'
  );
$$;

-- ------------------------------------------------------------
-- optimistic concurrency
-- ------------------------------------------------------------
alter table public.clients  add column if not exists version integer not null default 1;
alter table public.jobs     add column if not exists version integer not null default 1;
alter table public.expenses add column if not exists version integer not null default 1;
alter table public.invoices add column if not exists version integer not null default 1;

-- ------------------------------------------------------------
-- sales tax — percent, not a fraction. 8.05 means 8.05%.
-- Default 0 so nothing is taxed until Colin sets the current
-- Arizona TPT rate for the job's city. Do not seed a guessed rate.
-- ------------------------------------------------------------
alter table public.site_settings
  add column if not exists sales_tax_rate numeric(6, 4) not null default 0;

alter table public.site_settings
  drop constraint if exists site_settings_sales_tax_rate_check;

alter table public.site_settings
  add constraint site_settings_sales_tax_rate_check
  check (sales_tax_rate >= 0 and sales_tax_rate < 100);

-- ------------------------------------------------------------
-- website inquiries
-- ------------------------------------------------------------
create table if not exists public.inquiries (
  id            uuid primary key default uuid_generate_v4(),
  first_name    text,
  last_name     text,
  email         text not null,
  phone         text,
  project_type  text,
  message       text,
  status        text not null default 'new'
                  check (status in ('new', 'converted', 'spam', 'archived')),
  client_id     uuid references public.clients(id) on delete set null,
  job_id        uuid references public.jobs(id) on delete set null,
  version       integer not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists inquiries_status_idx on public.inquiries(status);
create index if not exists inquiries_created_at_idx on public.inquiries(created_at desc);

drop trigger if exists inquiries_touch_updated_at on public.inquiries;
create trigger inquiries_touch_updated_at
  before update on public.inquiries
  for each row execute procedure public.touch_updated_at();

alter table public.inquiries enable row level security;

drop policy if exists "inquiries admin all" on public.inquiries;
create policy "inquiries admin all"
  on public.inquiries for all
  using (public.is_admin())
  with check (public.is_admin());

-- ------------------------------------------------------------
-- rate limit + idempotency (service role only)
-- ------------------------------------------------------------
create table if not exists public.inquiry_rate_limits (
  ip_hash      text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  primary key (ip_hash, window_start)
);

alter table public.inquiry_rate_limits enable row level security;

create table if not exists public.idempotency_keys (
  key          text not null,
  user_id      uuid not null,
  fingerprint  text not null,
  status_code  integer,
  response     jsonb,
  created_at   timestamptz not null default now(),
  primary key (key, user_id)
);

alter table public.idempotency_keys enable row level security;
