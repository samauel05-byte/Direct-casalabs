-- El historial de NALA es inmutable, pero eso impedía eliminar a un usuario que ya había trabajado en NALA: borrar la cuenta pone
-- nala_events.actor en NULL (FK ON DELETE SET NULL) y el disparador lo rechazaba. Ahora solo se permite ESE cambio (actor → NULL,
-- nada más) y la propia fila conserva quién era en details.actor_eliminado, así el historial no pierde la atribución.
create or replace function public.nala_events_immutable() returns trigger
language plpgsql set search_path to 'public', 'auth' as $$
declare who text;
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.direct_tenants where id = old.tenant_id) then
    return old;
  end if;
  if tg_op = 'UPDATE' and old.actor is not null and new.actor is null and (to_jsonb(new) - 'actor') = (to_jsonb(old) - 'actor') then
    select email into who from auth.users where id = old.actor;
    new.details := coalesce(old.details, '{}'::jsonb) || jsonb_build_object('actor_eliminado', coalesce(who, old.actor::text));
    return new;
  end if;
  raise exception 'El historial de NALA es inmutable';
end $$;
