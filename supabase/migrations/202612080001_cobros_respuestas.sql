-- Cobros: respuestas a las promociones. Un vigilante lee el buzón de Cobros (IMAP), reconoce los correos que responden a una promoción
-- (por el enlace de baja firmado que viaja citado en la respuesta, o por el correo del remitente) y los guarda aquí para atenderlos
-- en la pestaña «Respuestas»: enviar el enlace de prueba, marcar atendido o descartar. Solo la llave de servicio accede (RLS cerrada).
create table if not exists public.cobros_replies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.direct_tenants(id) on delete cascade,
  message_id text not null,
  imap_uid bigint,
  from_email text not null,
  from_name text,
  subject text,
  body text,
  class text not null default 'other' check (class in ('interest','declined','optout','other')),
  status text not null default 'new' check (status in ('new','answered','dismissed')),
  campaign_id uuid,
  answered_at timestamptz,
  trial_link text,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists cobros_replies_msg on public.cobros_replies (tenant_id, message_id);
create index if not exists cobros_replies_estado on public.cobros_replies (tenant_id, status, received_at desc);
alter table public.cobros_replies enable row level security;

alter table public.cobros_log drop constraint if exists cobros_log_kind_check;
alter table public.cobros_log add constraint cobros_log_kind_check check (kind in ('reminder','invoice','promo','receipt','quote','factura','plan','reply'));

-- Posición del vigilante en el buzón (un solo buzón de Cobros para todas las empresas).
create table if not exists public.cobros_inbox_state (
  id text primary key,
  validity text,
  uid bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.cobros_inbox_state enable row level security;
