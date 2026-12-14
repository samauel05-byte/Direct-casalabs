-- Recuperar la clave por correo sin perder la bóveda.
-- Enlaces de un solo uso (solo se guarda el hash del token) y, al restablecer, la persona queda con la bóveda «pendiente» hasta que un
-- administrador con la bóveda abierta le entrega el secreto cifrado con la llave pública que la persona generó en su navegador.
create table if not exists public.direct_password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists direct_password_resets_user on public.direct_password_resets (user_id, created_at desc);
alter table public.direct_password_resets enable row level security;

alter table public.direct_profiles
  add column if not exists vault_pending boolean not null default false,
  add column if not exists recov_pub text,
  add column if not exists recov_salt text,
  add column if not exists recov_priv_iv text,
  add column if not exists recov_priv_ct text,
  add column if not exists vault_transfer_ct text;
