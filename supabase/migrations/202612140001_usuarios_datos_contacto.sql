-- Datos de contacto de cada usuario de Direct (los pone un administrador en Usuarios → Editar). Solo informativos: el acceso sigue siendo por usuario y contraseña.
alter table public.direct_profiles
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists contact_email text,
  add column if not exists phone text;
