-- Calendario fiscal: avisos por correo. Cada usuario (con acceso a Intereses moratorios) decide si quiere recibirlos,
-- en qué correo, con cuántos días de anticipación, qué tipos de obligación y su mes de cierre fiscal (IR-2).
-- Un cron diario manda un solo correo por usuario cuando algo vence en alguno de esos días; last_sent evita repetirlo el mismo día.
-- Solo la llave de servicio accede (RLS cerrada).
create table if not exists public.calendar_alert_subs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  email text not null,
  enabled boolean not null default true,
  days int[] not null default '{3,1,0}',
  cierre smallint not null default 12 check (cierre between 1 and 12),
  grupos text[] not null default '{formatos,itbis,anticipos,retenciones,renta}',
  last_sent date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calendar_alert_subs_enabled on public.calendar_alert_subs (enabled, last_sent);
alter table public.calendar_alert_subs enable row level security;
