-- OCR y flujo corto del bot (2026-12-03).
--
-- El bot ya no pregunta EPS ni servicio: los lee el OCR de la orden. Antes esos valores solo
-- quedaban en campos_extraidos y la solicitud se quedaba en ESPERANDO_DATOS para siempre.
-- 1. guardar_resultado_ocr llena documento, nombre, EPS y servicio cuando están VACÍOS (nunca
--    reemplaza lo que escribió el paciente o corrigió el equipo).
-- 2. recalcular_estado: el plan de tratamiento reemplaza la orden y la historia (continuidad), como
--    en el bot; EPS o servicio sin definir ya no son «esperando datos» sino verificación humana.
-- 3. Se completan las solicitudes abiertas con lo ya leído y se recalcula su estado.

create or replace function public.recalcular_estado(p_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  s public.solicitudes;
  v_alertas integer;
  v_estado text;
  v_plan boolean;
begin
  select * into s from public.solicitudes where id = p_id for update;
  if not found then
    return null;
  end if;
  if s.revision_humana = 'COMPLETADA' then
    return s.estado;
  end if;

  select count(*) into v_alertas from public.alertas where solicitud_id = p_id and not resuelta;
  v_plan := s.plan_estado = 'RECIBIDO';

  v_estado := case
    when 'ILEGIBLE' in (s.orden_estado, s.historia_estado) then 'DOCUMENTOS_POR_REENVIAR'
    when s.nombre is null or s.documento is null then 'ESPERANDO_DATOS'
    when s.orden_estado = 'NO_RECIBIDA' and not v_plan then 'ESPERANDO_ORDEN'
    when s.historia_estado = 'NO_RECIBIDA' and not v_plan then 'ESPERANDO_HISTORIA'
    when s.plan_estado = 'REQUERIDO_PENDIENTE' then 'ESPERANDO_PLAN'
    when v_alertas > 0
      or s.historia_estado = 'POSIBLEMENTE_INCOMPLETA'
      or s.autorizacion_estado in ('PENDIENTE_VERIFICACION_HUMANA', 'POSIBLEMENTE_UTILIZADA')
      or s.eps not in ('SALUD_TOTAL', 'SOS')
      or s.servicio_texto is null
      or s.categoria_probable in ('SIN_CLASIFICAR', 'FUERA_DE_ALCANCE')
      then 'PENDIENTE_VERIFICACION_HUMANA'
    else 'LISTA_PARA_REVISION'
  end;

  if v_estado is distinct from s.estado then
    update public.solicitudes set estado = v_estado where id = p_id;
  end if;
  return v_estado;
end;
$$;
revoke all on function public.recalcular_estado(uuid) from public, anon, authenticated;
grant execute on function public.recalcular_estado(uuid) to service_role;

create or replace function public.guardar_resultado_ocr(p_trabajo_id bigint, p_resultado jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sol uuid;
  s jsonb := coalesce(p_resultado -> 'solicitud', '{}'::jsonb);
begin
  select solicitud_id into v_sol
  from public.trabajos_ocr
  where id = p_trabajo_id and estado = 'EN_PROCESO'
  for update;
  if v_sol is null then
    return false;
  end if;

  update public.trabajos_ocr set
    estado = p_resultado ->> 'estado',
    tipo_documento = coalesce(p_resultado ->> 'tipo_documento', tipo_documento),
    legibilidad = p_resultado ->> 'legibilidad',
    pagina_actual = (p_resultado ->> 'pagina_actual')::integer,
    pagina_total = (p_resultado ->> 'pagina_total')::integer,
    error_codigo = p_resultado ->> 'error_codigo',
    terminado_en = now()
  where id = p_trabajo_id;

  insert into public.campos_extraidos (solicitud_id, campo, origen, valor_ocr, confianza, verificacion)
  select v_sol, c ->> 'campo', c ->> 'origen', left(c ->> 'valor_ocr', 200), c ->> 'confianza',
         coalesce(c ->> 'verificacion', 'SIN_COMPARAR')
  from jsonb_array_elements(coalesce(p_resultado -> 'campos', '[]'::jsonb)) c;

  insert into public.alertas (solicitud_id, codigo, detalle)
  select v_sol, a ->> 'codigo', a ->> 'detalle'
  from jsonb_array_elements(coalesce(p_resultado -> 'alertas', '[]'::jsonb)) a
  where not exists (
    select 1 from public.alertas x
    where x.solicitud_id = v_sol and x.codigo = a ->> 'codigo' and not x.resuelta
  );

  update public.solicitudes set
    -- Datos que el paciente no escribió: solo se llenan si están vacíos.
    documento = coalesce(documento, nullif(regexp_replace(s ->> 'documento', '[^0-9A-Za-z]', '', 'g'), '')),
    nombre = coalesce(nombre, nullif(left(s ->> 'nombre', 80), '')),
    eps = case when eps = 'SIN_DEFINIR' and s ->> 'eps' in ('SALUD_TOTAL', 'SOS') then s ->> 'eps' else eps end,
    servicio_texto = coalesce(servicio_texto, nullif(left(s ->> 'servicio_texto', 120), '')),
    orden_estado = coalesce(s ->> 'orden_estado', orden_estado),
    historia_estado = coalesce(s ->> 'historia_estado', historia_estado),
    plan_estado = coalesce(s ->> 'plan_estado', plan_estado),
    autorizacion_estado = coalesce(s ->> 'autorizacion_estado', autorizacion_estado),
    categoria_probable = coalesce(s ->> 'categoria_probable', categoria_probable),
    clasificacion_motivo = coalesce(s ->> 'clasificacion_motivo', clasificacion_motivo),
    clasificacion_confianza = coalesce(s ->> 'clasificacion_confianza', clasificacion_confianza),
    orden_vencimiento = coalesce((s ->> 'orden_vencimiento')::date, orden_vencimiento),
    orden_vencimiento_texto = coalesce(s ->> 'orden_vencimiento_texto', orden_vencimiento_texto),
    orden_vencimiento_confianza = coalesce(s ->> 'orden_vencimiento_confianza', orden_vencimiento_confianza)
  where id = v_sol;

  perform public.recalcular_estado(v_sol);
  return true;
end;
$$;
revoke all on function public.guardar_resultado_ocr(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.guardar_resultado_ocr(bigint, jsonb) to service_role;

-- Solicitudes abiertas: completar con lo que el OCR ya leyó (lectura ALTA o MEDIA, sin pisar nada).
with leidos as (
  select distinct on (solicitud_id, campo) solicitud_id, campo, valor_ocr
  from public.campos_extraidos
  where confianza in ('ALTA', 'MEDIA') and valor_ocr is not null
    and (campo <> 'SERVICIO' or origen in ('ORDEN', 'AUTORIZACION', 'PLAN'))
  order by solicitud_id, campo, id
)
update public.solicitudes s set
  documento = coalesce(s.documento, (select nullif(regexp_replace(l.valor_ocr, '[^0-9A-Za-z]', '', 'g'), '')
                                     from leidos l where l.solicitud_id = s.id and l.campo = 'DOCUMENTO')),
  nombre = coalesce(s.nombre, (select left(initcap(l.valor_ocr), 80) from leidos l where l.solicitud_id = s.id and l.campo = 'NOMBRE')),
  eps = case when s.eps = 'SIN_DEFINIR'
             then coalesce((select l.valor_ocr from leidos l where l.solicitud_id = s.id and l.campo = 'EPS'
                            and l.valor_ocr in ('SALUD_TOTAL', 'SOS')), s.eps)
             else s.eps end,
  servicio_texto = coalesce(s.servicio_texto, (select left(l.valor_ocr, 120) from leidos l where l.solicitud_id = s.id and l.campo = 'SERVICIO'))
where s.revision_humana is distinct from 'COMPLETADA'
  and (s.documento is null or s.nombre is null or s.eps = 'SIN_DEFINIR' or s.servicio_texto is null);

-- El motivo de consulta leído de historias (texto clínico) no debía guardarse como servicio.
delete from public.campos_extraidos where campo = 'SERVICIO' and origen = 'HISTORIA';

select public.recalcular_estado(id) from public.solicitudes;
