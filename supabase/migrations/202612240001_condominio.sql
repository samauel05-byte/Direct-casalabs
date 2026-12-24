-- Condominios: administración de varios condominios por firma (cuotas y cobros, gastos y presupuesto,
-- propietarios y unidades, avisos, solicitudes y reservas). Solo se escribe desde el servidor (service role).
alter table public.direct_profiles add column if not exists access_condominio boolean not null default false;

create table if not exists public.cd_condos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 180),
  rnc text, address text, contact text,
  currency text not null default 'DOP' check (currency in ('DOP','USD')),
  due_day int not null default 5 check (due_day between 1 and 28),
  default_fee numeric(14,2) not null default 0 check (default_fee >= 0),
  areas jsonb not null default '[]'::jsonb,
  notes text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists cd_condos_tenant_idx on public.cd_condos (tenant_id, name);

create table if not exists public.cd_units (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  code text not null check (char_length(trim(code)) between 1 and 40),
  owner_name text, owner_id text, owner_email text, owner_phone text,
  occupant_name text, occupant_phone text,
  aliquot numeric(8,4) not null default 0 check (aliquot >= 0),
  monthly_fee numeric(14,2) not null default 0 check (monthly_fee >= 0),
  notes text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (condo_id, code)
);
create index if not exists cd_units_condo_idx on public.cd_units (tenant_id, condo_id);

create table if not exists public.cd_charges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  unit_id uuid not null references public.cd_units(id) on delete cascade,
  period text not null check (period ~ '^20[0-9]{2}(0[1-9]|1[0-2])$'),
  kind text not null default 'cuota' check (kind in ('cuota','extra','mora','otro')),
  concept text not null check (char_length(trim(concept)) between 1 and 200),
  amount numeric(14,2) not null,
  due_date date,
  status text not null default 'active' check (status in ('active','void')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists cd_charges_cuota_uq on public.cd_charges (unit_id, period) where kind = 'cuota' and status = 'active';
create index if not exists cd_charges_condo_idx on public.cd_charges (tenant_id, condo_id, period);

create table if not exists public.cd_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  unit_id uuid not null references public.cd_units(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  paid_at date not null,
  method text not null default 'transferencia' check (method in ('efectivo','transferencia','cheque','tarjeta','otro')),
  reference text, notes text,
  receipt_no bigint generated always as identity,
  status text not null default 'active' check (status in ('active','void')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cd_payments_condo_idx on public.cd_payments (tenant_id, condo_id, paid_at);

create table if not exists public.cd_expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  spent_at date not null,
  category text not null check (char_length(trim(category)) between 1 and 80),
  vendor text, vendor_rnc text, ncf text,
  description text,
  amount numeric(14,2) not null check (amount >= 0),
  status text not null default 'active' check (status in ('active','void')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cd_expenses_condo_idx on public.cd_expenses (tenant_id, condo_id, spent_at);

create table if not exists public.cd_budget (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  category text not null check (char_length(trim(category)) between 1 and 80),
  amount numeric(14,2) not null default 0 check (amount >= 0),
  unique (condo_id, year, category)
);

create table if not exists public.cd_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  kind text not null default 'aviso' check (kind in ('aviso','acta')),
  title text not null check (char_length(trim(title)) between 1 and 200),
  body text, held_at date,
  status text not null default 'active' check (status in ('active','void')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.cd_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  unit_id uuid references public.cd_units(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 200),
  description text,
  priority text not null default 'normal' check (priority in ('baja','normal','alta')),
  state text not null default 'abierta' check (state in ('abierta','en_proceso','resuelta','cerrada')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.cd_bookings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  condo_id uuid not null references public.cd_condos(id) on delete cascade,
  unit_id uuid references public.cd_units(id) on delete set null,
  area text not null check (char_length(trim(area)) between 1 and 80),
  day date not null, start_time time not null, end_time time not null,
  notes text,
  status text not null default 'active' check (status in ('active','void')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);
create index if not exists cd_bookings_condo_idx on public.cd_bookings (tenant_id, condo_id, day);

do $$ declare t text; begin
  foreach t in array array['cd_condos','cd_units','cd_charges','cd_payments','cd_expenses','cd_budget','cd_notices','cd_requests','cd_bookings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists deny_jwt on public.%I', t);
    execute format('create policy deny_jwt on public.%I for all to authenticated using (false) with check (false)', t);
  end loop;
end $$;
