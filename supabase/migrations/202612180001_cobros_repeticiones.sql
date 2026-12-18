-- Cobros: envíos repetidos de promociones. Cada serie guarda el mensaje y la lista, cada cuántos días se repite
-- y hasta cuándo. En cada pasada del cron las series vencidas ponen sus correos en la cola (cobros_outbox), que
-- respeta la lista de bajas al momento de enviar. Solo la llave de servicio accede (RLS cerrada).
create table if not exists public.cobros_repeats (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  name text not null,
  auto boolean not null default true,
  offer text not null default 'general',
  subject text,
  body text,
  sender text not null default 'noreply' check (sender in ('ventas','noreply','administracion')),
  emails jsonb not null default '[]'::jsonb,          -- [{ "email": "...", "name": "..." }]
  every_days int not null check (every_days between 1 and 90),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  runs int not null default 0,
  queued_total int not null default 0,
  campaign_id uuid references public.cobros_campaigns(id) on delete set null,
  status text not null default 'active' check (status in ('active','finished','stopped')),
  created_at timestamptz not null default now()
);
create index if not exists cobros_repeats_due on public.cobros_repeats (status, next_run_at);
alter table public.cobros_repeats enable row level security;
