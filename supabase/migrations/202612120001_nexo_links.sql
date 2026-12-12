-- Vinculación Nexo → Direct: qué usuario de Direct corresponde al correo de cada persona de Nexo.
-- Solo la lee el servidor (rol de servicio) para validar el pase firmado de Nexo; el navegador no tiene acceso.
create table if not exists public.direct_nexo_links (
  nexo_email text primary key check (nexo_email = lower(nexo_email)),
  user_id uuid not null references public.direct_profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.direct_nexo_links enable row level security;
revoke all on public.direct_nexo_links from anon, authenticated;

-- Samuel Roa (info@casalabs.com.do en Nexo) = usuario root de Direct.
insert into public.direct_nexo_links (nexo_email, user_id)
select 'info@casalabs.com.do', u.id from auth.users u where u.email = 'root@direct.local'
on conflict (nexo_email) do update set user_id = excluded.user_id;
