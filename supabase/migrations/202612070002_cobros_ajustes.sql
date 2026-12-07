-- Cobros: ajustes por firma (clave → JSON). Primer uso: «bank» = datos para pagar por transferencia o depósito, que se agregan a los
-- correos de cobro y recordatorio. Solo la llave de servicio lee/escribe (RLS cerrada); los datos no van en el código.
create table if not exists public.cobros_settings (
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key)
);
alter table public.cobros_settings enable row level security;
