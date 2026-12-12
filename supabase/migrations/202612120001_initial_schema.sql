-- One-owner tailor workspace. Every row is scoped to the authenticated Supabase user.
create extension if not exists pgcrypto;

create table public.tailor_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tailor_name text not null default '',
  business_name text not null default '',
  phone text not null default '',
  address text not null default '',
  pix_key text not null default '',
  timezone text not null default 'America/Manaus',
  updated_at timestamptz not null default now(),
  constraint tailor_profiles_timezone_not_blank check (length(trim(timezone)) > 0)
);

create table public.business_schedule (
  user_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  is_working boolean not null default false,
  work_minutes integer not null default 0 check (work_minutes between 0 and 1440),
  primary key (user_id, weekday),
  constraint schedule_closed_day_has_no_capacity check (is_working or work_minutes = 0)
);

create table public.closed_dates (
  user_id uuid not null references auth.users(id) on delete cascade,
  closed_on date not null,
  label text not null default '',
  primary key (user_id, closed_on)
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  phone text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  description text,
  base_price_cents integer not null check (base_price_cents >= 0),
  base_minutes integer not null check (base_minutes > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.complexity_options (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  service_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 100),
  price_adjustment_kind text not null check (price_adjustment_kind in ('fixed', 'percent')),
  price_adjustment numeric(12,2) not null default 0,
  time_adjustment_kind text not null check (time_adjustment_kind in ('fixed', 'percent')),
  time_adjustment numeric(12,2) not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (service_id, user_id) references public.services(id, user_id) on delete cascade,
  constraint price_percent_cannot_reduce_below_zero check (price_adjustment_kind <> 'percent' or price_adjustment >= -100),
  constraint time_percent_cannot_reduce_below_zero check (time_adjustment_kind <> 'percent' or time_adjustment >= -100)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  order_date date not null default current_date,
  estimated_completion_date date,
  calculated_total_cents integer not null check (calculated_total_cents >= 0),
  agreed_total_cents integer not null check (agreed_total_cents >= 0),
  status text not null default 'Novo' check (status in ('Novo', 'Em andamento', 'Pronto', 'Entregue', 'Cancelado')),
  remaining_work_minutes integer not null default 0 check (remaining_work_minutes >= 0),
  queue_priority smallint not null default 0 check (queue_priority between 0 and 10),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (client_id, user_id) references public.clients(id, user_id) on delete restrict
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid not null,
  service_id uuid,
  complexity_id uuid,
  service_name text not null check (length(trim(service_name)) > 0),
  complexity_name text not null check (length(trim(complexity_name)) > 0),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  quantity integer not null check (quantity > 0),
  estimated_minutes integer not null check (estimated_minutes >= 0),
  notes text not null default '',
  created_at timestamptz not null default now(),
  foreign key (order_id, user_id) references public.orders(id, user_id) on delete cascade,
  foreign key (service_id, user_id) references public.services(id, user_id) on delete restrict,
  foreign key (complexity_id, user_id) references public.complexity_options(id, user_id) on delete restrict
);

create index orders_user_status_due_idx on public.orders(user_id, status, estimated_completion_date);
create index orders_user_client_idx on public.orders(user_id, client_id);
create index order_items_order_idx on public.order_items(order_id);
create index complexity_options_service_idx on public.complexity_options(service_id, sort_order);

alter table public.tailor_profiles enable row level security;
alter table public.business_schedule enable row level security;
alter table public.closed_dates enable row level security;
alter table public.clients enable row level security;
alter table public.services enable row level security;
alter table public.complexity_options enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

create policy "owner manages tailor profile" on public.tailor_profiles for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages schedule" on public.business_schedule for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages closed dates" on public.closed_dates for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages clients" on public.clients for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages services" on public.services for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages complexity options" on public.complexity_options for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages orders" on public.orders for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages order items" on public.order_items for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.tailor_profiles, public.business_schedule, public.closed_dates,
  public.clients, public.services, public.complexity_options, public.orders, public.order_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;
