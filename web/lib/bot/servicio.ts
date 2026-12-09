// Conecta el motor de conversación con la base de datos y el canal de envío.
// Los logs solo llevan códigos técnicos: nunca teléfonos, nombres ni texto de los mensajes.

import type { SupabaseClient } from "@supabase/supabase-js";
import { cargarCatalogo } from "@/lib/catalogo-agendas";
import { crearClienteAdmin } from "@/lib/supabase/admin";
import { claveLimite, dentroDelLimite } from "@/lib/limites";
import { enviar } from "./canal";
import { botActivo } from "./estado";
import { ALERTA_SIN_RESPUESTA, despuesDeDocumentos, MINUTOS_CANCELACION } from "./guiado";
import { M } from "./mensajes";
import type { CampoLeido, DocumentoRecibido } from "./recoleccion";
import { ESTADO_INICIAL, procesar, type Accion, type Canal, type Datos, type Entrada, type Estado, type Paso } from "./motor";

const MAX_DOCUMENTOS_POR_SOLICITUD = 30;
const COLUMNAS_SOLICITUD = "documento, nombre, eps, eps_texto, servicio_texto, servicio_cita_id, edad, fecha_nacimiento, historia_estado, ultima_asistencia, preferencia_horario";

type Conversacion = { telefono: string; solicitud_id: string | null; paso: Paso; datos: Datos };

/** La limpieza no necesita correr con cada mensaje: 1 de cada 20 basta y ahorra dos consultas. */
const PROBABILIDAD_LIMPIEZA = 0.05;
const MINUTOS_ENTRE_REENVIOS = 30;
/** Un acuse por tanda de fotos (llegan varias a la vez, cada una en su propio webhook). */
const SEGUNDOS_ENTRE_ACUSES = 600;
/** El worker de OCR late cada 30 s; sin latido en 3 min se da por apagado. */
const MINUTOS_SIN_LATIDO = 3;

async function lectorActivo(db: SupabaseClient): Promise<boolean> {
  const { data } = await db.from("estado_worker").select("ultimo_latido, detenido_en").order("ultimo_latido", { ascending: false }).limit(1).maybeSingle();
  if (!data?.ultimo_latido || data.detenido_en) return false;
  return Date.now() - new Date(data.ultimo_latido).getTime() < MINUTOS_SIN_LATIDO * 60_000;
}

/** Una persona del equipo escribió desde la app: el bot no responde en esa conversación por este tiempo. */
const HORAS_SILENCIO_PERSONA = 12;

export async function marcarAtendidoPorPersona(telefono: string) {
  const db = crearClienteAdmin();
  const ahora = new Date().toISOString();
  const { data: conv } = await db.from("conversaciones").select("datos").eq("telefono", telefono).maybeSingle<{ datos: Datos }>();
  if (conv) await db.from("conversaciones").update({ datos: { ...(conv.datos ?? {}), personaAtiende: ahora } }).eq("telefono", telefono);
  else await db.from("conversaciones").insert({ telefono, paso: "INICIO", datos: { personaAtiende: ahora } });
}

const atiendePersona = (datos: Datos | null | undefined) =>
  !!datos?.asesorSolicitado ||
  !!datos?.personaAtiende && Date.now() - new Date(datos.personaAtiende).getTime() < HORAS_SILENCIO_PERSONA * 3_600_000;

/** Solicitudes sin terminar y sin respuesta del paciente en un día: se cancelan (alerta para cerrarlas). */
async function cancelarSinRespuesta(db: SupabaseClient) {
  const limite = new Date(Date.now() - MINUTOS_CANCELACION * 60_000).toISOString();
  const { data } = await db
    .from("conversaciones")
    .select("telefono, solicitud_id")
    .not("solicitud_id", "is", null)
    .neq("paso", "FINAL")
    .is("datos->>asesorSolicitado", null) // la atiende el equipo: no se cancela
    .lt("actualizado_en", limite)
    .limit(50);
  for (const c of data ?? []) {
    await alertar(db, c.solicitud_id as string, ALERTA_SIN_RESPUESTA.codigo, ALERTA_SIN_RESPUESTA.detalle);
    await db.rpc("recalcular_estado", { p_id: c.solicitud_id });
    // Lo próximo que escriba empieza una conversación nueva.
    await db.from("conversaciones").delete().eq("telefono", c.telefono).lt("actualizado_en", limite);
  }
}

async function limpiarAntiguos(db: SupabaseClient) {
  await cancelarSinRespuesta(db);
  const hace2dias = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const hace7dias = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // Conversaciones que nunca llegaron a autorizar (sin solicitud) e IDs de mensajes viejos.
  await db.from("conversaciones").delete().is("solicitud_id", null).lt("actualizado_en", hace2dias);
  await db.from("mensajes_procesados").delete().lt("recibido_en", hace7dias);
}

async function alertar(db: SupabaseClient, solicitudId: string, codigo: string, detalle: string) {
  // No repetir una alerta abierta con el mismo código.
  const { count } = await db
    .from("alertas")
    .select("id", { count: "exact", head: true })
    .eq("solicitud_id", solicitudId)
    .eq("codigo", codigo)
    .eq("resuelta", false);
  if (!count) await db.from("alertas").insert({ solicitud_id: solicitudId, codigo, detalle });
}

/** RB-064: varias solicitudes activas con el mismo documento se marcan para revisión. */
async function revisarMismoPaciente(db: SupabaseClient, documento: string) {
  const { data } = await db.from("solicitudes").select("id").eq("documento", documento);
  const ids = (data ?? []).map((f) => f.id as string);
  if (ids.length < 2) return;
  const detalle = `Este paciente tiene ${ids.length} solicitudes activas con el mismo documento. Confirmar que son independientes (otra orden o diagnóstico) y no un duplicado.`;
  for (const id of ids) await alertar(db, id, "MISMO_PACIENTE_MULTIPLES_SOLICITUDES", detalle);
}

async function aplicar(
  db: SupabaseClient,
  acciones: Accion[],
  solicitudId: string | null,
  telefono: string,
  datos: Datos,
): Promise<string | null> {
  for (const a of acciones) {
    switch (a.tipo) {
      case "crearSolicitud": {
        const { data, error } = await db
          .from("solicitudes")
          .insert({
            telefono,
            creada_en: datos.inicio ?? new Date().toISOString(),
            consentimiento_en: new Date().toISOString(),
            estado: "ESPERANDO_DATOS",
          })
          .select("id")
          .single();
        if (error) throw new Error("crear_solicitud");
        solicitudId = data.id as string;
        break;
      }
      case "nuevaSolicitud":
        solicitudId = null;
        break;
      case "actualizar": {
        if (!solicitudId) break;
        const { error } = await db.from("solicitudes").update(a.campos).eq("id", solicitudId);
        if (error) throw new Error("actualizar_solicitud");
        if (a.campos.documento) await revisarMismoPaciente(db, a.campos.documento);
        break;
      }
      case "encolar": {
        if (!solicitudId) break;
        // Tope por solicitud: evita que alguien llene la cola (y el equipo de la sede) con archivos.
        const { count } = await db
          .from("trabajos_ocr")
          .select("id", { count: "exact", head: true })
          .eq("solicitud_id", solicitudId);
        if ((count ?? 0) >= MAX_DOCUMENTOS_POR_SOLICITUD) {
          await alertar(db, solicitudId, "DEMASIADOS_DOCUMENTOS",
            `La solicitud alcanzó el máximo de ${MAX_DOCUMENTOS_POR_SOLICITUD} documentos y no se procesarán más. Revisar el chat en WhatsApp.`);
          break;
        }
        const { error } = await db
          .from("trabajos_ocr")
          .insert({ solicitud_id: solicitudId, media_id: a.mediaId, tipo_documento: a.tipoDocumento });
        if (error) throw new Error("encolar_documento");
        break;
      }
      case "alerta":
        if (solicitudId) await alertar(db, solicitudId, a.codigo, a.detalle);
        break;
    }
  }
  return solicitudId;
}

/** Procesa un mensaje entrante del paciente y envía las respuestas. */
/** ¿El fallo fue al enviar la respuesta (proveedor o configuración) o dentro del bot (base de datos)? */
export function origenDeFallo(codigo: string): "envio" | "bot" {
  return /_envio_|^falta_configuracion_(kapso|meta)$/.test(codigo) ? "envio" : "bot";
}

export async function manejarEntrada(telefono: string, entrada: Entrada, canal: Canal) {
  const db = crearClienteAdmin();
  if (Math.random() < PROBABILIDAD_LIMPIEZA) await limpiarAntiguos(db);

  const { data: conv } = await db.from("conversaciones").select("*").eq("telefono", telefono).maybeSingle<Conversacion>();
  // Una persona del equipo está atendiendo por la app: el bot no se mete en la conversación.
  if (atiendePersona(conv?.datos)) return;
  const estado: Estado = conv ? { paso: conv.paso, datos: conv.datos ?? {} } : ESTADO_INICIAL;

  let solicitud = null;
  let documentos: DocumentoRecibido[] = [];
  let campos: CampoLeido[] = [];
  if (conv?.solicitud_id) {
    const [{ data: docs }, { data: cs }, { data }] = await Promise.all([
      db.from("trabajos_ocr").select("tipo_documento, estado").eq("solicitud_id", conv.solicitud_id),
      db.from("campos_extraidos").select("campo, confianza, valor_ocr").eq("solicitud_id", conv.solicitud_id).in("campo", ["DOCUMENTO", "NOMBRE"]),
      db
        .from("solicitudes")
        .select(COLUMNAS_SOLICITUD)
        .eq("id", conv.solicitud_id)
        .maybeSingle(),
    ]);
    documentos = (docs ?? []) as DocumentoRecibido[];
    campos = (cs ?? []) as CampoLeido[];
    solicitud = data;
  }

  // Servicios y horarios del panel Agendas. Sin catálogo (error de lectura) el bot sigue funcionando
  // con el servicio en texto libre y sin informar horarios.
  const catalogo = await cargarCatalogo(db);
  const r = procesar(estado, entrada, { ahora: new Date().toISOString(), solicitud, catalogo, documentos, campos });
  const datos: Datos = { ...r.estado.datos, canal };

  const solicitudId = await aplicar(db, r.acciones, conv?.solicitud_id ?? null, telefono, datos);

  if (solicitudId) {
    await db.from("solicitudes").update({ ultima_interaccion: new Date().toISOString() }).eq("id", solicitudId);
    // Sin acciones no cambió nada de la solicitud: no hace falta recalcular su estado.
    if (r.acciones.length) await db.rpc("recalcular_estado", { p_id: solicitudId });
  }

  if (r.estado.paso === "INICIO" && !solicitudId) {
    // No autorizó: no se guarda nada de la conversación.
    await db.from("conversaciones").delete().eq("telefono", telefono);
  } else {
    const { error } = await db.from("conversaciones").upsert({
      telefono,
      solicitud_id: solicitudId,
      paso: r.estado.paso,
      datos,
      actualizado_en: new Date().toISOString(),
    });
    if (error) throw new Error("guardar_conversacion");
  }

  await enviar(db, canal, telefono, r.respuestas);

  // Fotos mientras se recogen los documentos: el bot calla hasta que el OCR las lee. Se acusa recibo
  // de inmediato y, si el lector de la sede está apagado, se avisa al paciente y al equipo.
  if (entrada.tipo === "media" && !r.respuestas.length && r.estado.paso === "RECOLECTANDO" && solicitudId
    && (await dentroDelLimite(claveLimite("acuse", telefono), 1, SEGUNDOS_ENTRE_ACUSES))) {
    const lector = await lectorActivo(db);
    if (!lector) {
      await alertar(db, solicitudId, "LECTOR_APAGADO",
        "Llegaron documentos y el lector de la sede (OCR) no está funcionando. Revisar los documentos en WhatsApp y encender el lector.");
    }
    await enviar(db, canal, telefono, [lector ? M.g.recibiendo : M.g.recibiendoSinLector]);
  }
}

/**
 * Aviso al paciente después de que el worker lee un documento. Solo escribe si hay algo que
 * pedir o confirmar.
 */
export async function avisarDocumentoProcesado(trabajoId: number) {
  const db = crearClienteAdmin();
  const { data: trabajo } = await db
    .from("trabajos_ocr")
    .select("solicitud_id, estado, tipo_documento, error_codigo")
    .eq("id", trabajoId)
    .maybeSingle();
  if (!trabajo) return "sin_trabajo";

  const { data: conv } = await db
    .from("conversaciones")
    .select("telefono, paso, datos, actualizado_en")
    .eq("solicitud_id", trabajo.solicitud_id)
    .maybeSingle<Pick<Conversacion, "telefono" | "paso" | "datos"> & { actualizado_en: string }>();
  if (!conv) return "sin_conversacion";
  if (atiendePersona(conv.datos)) return "atiende_persona";

  let texto: string | null = null;
  // Conversación guiada: cuando ya no quedan documentos por leer, una sola respuesta con lo que se
  // reconoció y el siguiente paso (o el resumen para confirmar).
  if (conv.paso === "RECOLECTANDO") {
    if (!(await botActivo(db))) return "bot_pausado";
    const [{ data: s }, { data: docs }, { data: cs }, catalogo] = await Promise.all([
      db.from("solicitudes").select(COLUMNAS_SOLICITUD).eq("id", trabajo.solicitud_id).maybeSingle(),
      db.from("trabajos_ocr").select("tipo_documento, estado").eq("solicitud_id", trabajo.solicitud_id),
      db.from("campos_extraidos").select("campo, confianza, valor_ocr").eq("solicitud_id", trabajo.solicitud_id).in("campo", ["DOCUMENTO", "NOMBRE"]),
      cargarCatalogo(db),
    ]);
    const r = despuesDeDocumentos(
      { paso: conv.paso, datos: conv.datos ?? {} },
      { ahora: new Date().toISOString(), solicitud: s, catalogo, documentos: (docs ?? []) as DocumentoRecibido[], campos: (cs ?? []) as CampoLeido[] },
    );
    if (r.respuestas.length) {
      // Si dos documentos terminan a la vez, o el paciente escribió mientras tanto, responde uno solo.
      const { data: tomada } = await db
        .from("conversaciones")
        .update({ paso: r.estado.paso, datos: r.estado.datos, actualizado_en: new Date().toISOString() })
        .eq("solicitud_id", trabajo.solicitud_id)
        .eq("actualizado_en", conv.actualizado_en)
        .select("telefono");
      if (!tomada?.length) return "ya_avisado";
      await aplicar(db, r.acciones, trabajo.solicitud_id, conv.telefono, r.estado.datos);
      if (r.acciones.length) await db.rpc("recalcular_estado", { p_id: trabajo.solicitud_id });
      texto = r.respuestas[0];
    }
  }
  if (!texto && trabajo.estado === "REENVIO_REQUERIDO") {
    // Varias fotos ilegibles seguidas: un solo aviso cada media hora.
    const ultimo = conv.datos?.avisoReenvio ? new Date(conv.datos.avisoReenvio).getTime() : 0;
    if (Date.now() - ultimo < MINUTOS_ENTRE_REENVIOS * 60_000) return "reenvio_ya_pedido";
    await db
      .from("conversaciones")
      .update({ datos: { ...(conv.datos ?? {}), avisoReenvio: new Date().toISOString() } })
      .eq("solicitud_id", trabajo.solicitud_id);
    texto = trabajo.error_codigo ? M.reenvioNoProcesable : M.reenvioIlegible;
  } else if (!texto && trabajo.tipo_documento === "HISTORIA" && conv.paso !== "HISTORIA" && conv.paso !== "RECOLECTANDO") {
    // Mientras el paciente sigue enviando páginas no se interrumpe; al escribir LISTO el bot ya avisa.
    const { data: s } = await db.from("solicitudes").select("historia_estado").eq("id", trabajo.solicitud_id).maybeSingle();
    if (s?.historia_estado === "POSIBLEMENTE_INCOMPLETA") texto = M.historiaIncompleta;
  }
  if (!texto) return "sin_aviso";
  // Conversaciones viejas del simulador (ya eliminado) no se avisan: su número es ficticio.
  if (((conv.datos?.canal as string | undefined) ?? "whatsapp") !== "whatsapp") return "sin_aviso";
  if (!(await botActivo(db))) return "bot_pausado";

  await enviar(db, "whatsapp", conv.telefono, [texto]);
  return "avisado";
}
