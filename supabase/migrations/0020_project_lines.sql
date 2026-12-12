-- Roachwood — project line items and change history.
--
-- Projects are the existing jobs table. Line items are their own rows
-- so a single line can be patched and a batch can add, update, and
-- remove with a version check. Totals are computed in the API from
-- these rows and site_settings.sales_tax_rate. They are not stored here.

create table if not exists public.project_line_items (
  id               uuid primary key default uuid_generate_v4(),
  job_id           uuid not null references public.jobs(id) on delete cascade,
  kind             text not null
                     check (kind in (
                       'labor', 'materials', 'finish', 'install',
                       'delivery', 'discount', 'pass_through'
                     )),
  description      text not null,
  quantity         numeric(12, 3) not null check (quantity > 0),
  unit_price_cents integer not null,
  taxable          boolean not null default true,
  position         integer not null default 0,
  version          integer not null default 1,
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists project_line_items_job_idx
  on public.project_line_items (job_id)
  where deleted_at is null;

drop trigger if exists project_line_items_touch on public.project_line_items;
create trigger project_line_items_touch
  before update on public.project_line_items
  for each row execute procedure public.touch_updated_at();

create table if not exists public.project_history (
  id         uuid primary key default uuid_generate_v4(),
  job_id     uuid not null references public.jobs(id) on delete cascade,
  actor_id   uuid references public.profiles(id) on delete set null,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists project_history_job_idx
  on public.project_history (job_id, created_at desc);

alter table public.project_line_items enable row level security;
alter table public.project_history enable row level security;

drop policy if exists "project_line_items admin all" on public.project_line_items;
create policy "project_line_items admin all"
  on public.project_line_items for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "project_line_items client read" on public.project_line_items;
create policy "project_line_items client read"
  on public.project_line_items for select
  using (
    exists (
      select 1 from public.jobs j
      join public.clients c on c.id = j.client_id
      where j.id = project_line_items.job_id
        and c.profile_id = auth.uid()
    )
  );

drop policy if exists "project_history admin all" on public.project_history;
create policy "project_history admin all"
  on public.project_history for all
  using (public.is_admin())
  with check (public.is_admin());
