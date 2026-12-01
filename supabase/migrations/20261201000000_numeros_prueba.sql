-- Números de prueba del piloto. El número del bot está en coexistencia con la app de WhatsApp
-- Business, así que todos los pacientes reales pasan por el webhook. Mientras el piloto no esté
-- aprobado, el bot solo atiende los números de esta lista; a los demás no les responde ni les guarda
-- nada. Solo super_admin ve y modifica la lista (desde Configuración → Números de prueba).

create table public.numeros_prueba (
  telefono text primary key check (telefono ~ '^[0-9]{8,15}$'),
  etiqueta text check (etiqueta is null or char_length(etiqueta) between 1 and 60),
  agregado_por uuid references auth.users (id) on delete set null,
  agregado_en timestamptz not null default now()
);

alter table public.numeros_prueba enable row level security;
revoke all on public.numeros_prueba from anon, authenticated;
grant select on public.numeros_prueba to authenticated;
grant select on public.numeros_prueba to service_role;
create policy numeros_prueba_ver on public.numeros_prueba
  for select to authenticated using ((select private.rol_actual()) = 'super_admin');

alter table public.auditoria drop constraint auditoria_accion_check;
alter table public.auditoria add constraint auditoria_accion_check check (accion in (
  'CERRAR_SOLICITUD', 'EXPORTAR_LISTA', 'TOMAR_SOLICITUD', 'DEVOLVER_SOLICITUD',
  'ASIGNAR_SOLICITUD', 'GESTION_USUARIO', 'CAMBIAR_ESTADO_BOT', 'GESTION_AGENDAS',
  'REVISAR_ERRORES', 'CAMBIAR_ESTADO_OCR', 'CAMBIAR_MODO_SIMULACION', 'GESTION_NUMEROS_PRUEBA'));

-- Teléfono ya normalizado por el panel (solo dígitos, con indicativo). En la auditoría solo quedan
-- los últimos 4 dígitos.
create function public.agregar_numero_prueba(p_telefono text, p_etiqueta text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select private.rol_actual()), '') <> 'super_admin' then
    raise exception 'no_autorizado';
  end if;
  insert into public.numeros_prueba (telefono, etiqueta, agregado_por)
  values (p_telefono, nullif(btrim(p_etiqueta), ''), (select auth.uid()))
  on conflict (telefono) do update set etiqueta = excluded.etiqueta;
  perform private.auditar('GESTION_NUMEROS_PRUEBA', 'agregar ...' || right(p_telefono, 4));
end;
$$;

create function public.quitar_numero_prueba(p_telefono text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select private.rol_actual()), '') <> 'super_admin' then
    raise exception 'no_autorizado';
  end if;
  delete from public.numeros_prueba where telefono = p_telefono;
  perform private.auditar('GESTION_NUMEROS_PRUEBA', 'quitar ...' || right(p_telefono, 4));
end;
$$;

revoke all on function public.agregar_numero_prueba(text, text) from public, anon;
revoke all on function public.quitar_numero_prueba(text) from public, anon;
grant execute on function public.agregar_numero_prueba(text, text) to authenticated;
grant execute on function public.quitar_numero_prueba(text) to authenticated;

-- Los números se cargan desde el panel (no se versionan teléfonos en el repositorio).
