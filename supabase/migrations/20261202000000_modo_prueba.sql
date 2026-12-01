-- Modo prueba reemplaza al modo simulación.
--   modo_prueba encendido (por defecto): el bot solo atiende los números de public.numeros_prueba.
--   modo_prueba apagado: el bot atiende a todos los que escriban (solo con el piloto aprobado).
-- Se elimina el simulador de WhatsApp: su columna `simulacion` y la tabla `mensajes_simulador`
-- (solo tenía conversaciones con números ficticios).

alter table public.configuracion_bot add column modo_prueba boolean not null default true;
alter table public.configuracion_bot drop column simulacion;
drop table public.mensajes_simulador;

alter table public.auditoria drop constraint auditoria_accion_check;
alter table public.auditoria add constraint auditoria_accion_check check (accion in (
  'CERRAR_SOLICITUD', 'EXPORTAR_LISTA', 'TOMAR_SOLICITUD', 'DEVOLVER_SOLICITUD',
  'ASIGNAR_SOLICITUD', 'GESTION_USUARIO', 'CAMBIAR_ESTADO_BOT', 'GESTION_AGENDAS',
  'REVISAR_ERRORES', 'CAMBIAR_ESTADO_OCR', 'CAMBIAR_MODO_SIMULACION', 'GESTION_NUMEROS_PRUEBA',
  'CAMBIAR_MODO_PRUEBA'));

create or replace function public.cambiar_configuracion(p_clave text, p_valor boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select private.rol_actual()), '') <> 'super_admin' then
    raise exception 'no_autorizado';
  end if;
  case p_clave
    when 'bot' then
      update public.configuracion_bot set activo = p_valor, cambiado_por = (select auth.uid()), cambiado_en = now() where id = 1;
      perform private.auditar('CAMBIAR_ESTADO_BOT', case when p_valor then 'activar' else 'pausar' end);
    when 'ocr' then
      update public.configuracion_bot set ocr_activo = p_valor, cambiado_por = (select auth.uid()), cambiado_en = now() where id = 1;
      perform private.auditar('CAMBIAR_ESTADO_OCR', case when p_valor then 'activar' else 'pausar' end);
    when 'prueba' then
      update public.configuracion_bot set modo_prueba = p_valor, cambiado_por = (select auth.uid()), cambiado_en = now() where id = 1;
      perform private.auditar('CAMBIAR_MODO_PRUEBA', case when p_valor then 'activar' else 'apagar' end);
    else
      raise exception 'clave_invalida';
  end case;
  return p_valor;
end;
$$;
