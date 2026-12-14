-- Cobros: grupos guardados de correos para Promociones (se guardan una vez y se vuelven a usar en cada campaña).
-- Solo la llave de servicio accede (RLS cerrada).
create table if not exists public.cobros_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  name text not null,
  emails jsonb not null default '[]'::jsonb,   -- [{ "email": "...", "name": "..." }]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists cobros_groups_tenant_name on public.cobros_groups (tenant_id, lower(name));
alter table public.cobros_groups enable row level security;
