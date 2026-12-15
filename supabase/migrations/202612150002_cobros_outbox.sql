-- Cobros: cola de correos sueltos. Un correo puesto en la cola sale en la siguiente pasada del cron (cada ~10 min)
-- por el buzón indicado (por omisión ventas@), con el pie de baja de las promociones, respetando la lista de bajas y
-- quedando en el historial. Solo la llave de servicio accede (RLS cerrada).
create table if not exists public.cobros_outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  to_email text not null,
  to_name text,
  subject text not null,
  body text not null,
  sender text not null default 'ventas' check (sender in ('ventas','noreply','administracion')),
  campaign_id uuid references public.cobros_campaigns(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists cobros_outbox_queue on public.cobros_outbox (status, created_at);
alter table public.cobros_outbox enable row level security;
