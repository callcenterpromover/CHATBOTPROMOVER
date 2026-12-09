// Conversación guiada (docs/superpowers/specs/2026-12-02-conversacion-guiada-design.md).
// Entiende qué quiere el paciente, responde siempre con el siguiente paso, informa los horarios de
// Agendas y confirma los datos. Función pura: no toca la base ni la red. Un mensaje del paciente recibe
// UNA respuesta (las partes se unen). Nunca confirma citas: las asigna el equipo.

import { franjasPara, opcionesPaciente, type ServicioCita } from "../horarios";
import { DIAS_MAX_INASISTENCIA, diasDesde, interpretarUltimaAsistencia } from "./flujo";
import {
  detectarEps, detectarFechaNacimiento, edadEn, fechaCorta, detectarFamilia, detectarIntencion, detectarPreferencia, FAMILIAS, familiaDe,
  familiasDisponibles, horariosDe, serviciosDe, type Familia,
} from "./intencion";
import { M } from "./mensajes";
import { ESTADO_INICIAL, type Accion, type CamposSolicitud, type Contexto, type Datos, type Entrada, type Espera, type Estado, type Resultado, type SolicitudContexto } from "./motor";
import { enumerar, estadoRecoleccion, extraerDocumentos, extraerNombre, extraerNombreDePila, hayIlegibles, minutosDesde, MINUTOS_ESPERA, tieneMarcadorNombre } from "./recoleccion";
import {
  ALERTA_CAMBIO_CITA, ALERTA_DESISTE, ALERTA_EPS, ALERTA_PERSONA, ANUNCIA_ENVIO, CAMBIO_CITA, CANCELAR, clave1,
  epsNoAtendida, ES_NUEVA, esCorreccion, esCortesia, NO_SE, NO_TENGO, normalizar, OTRO_PACIENTE, PARA_PACIENTE, PIDE_PERSONA, RECHAZO, REFIERE_FOTO,
} from "./texto";

const CONFIRMA = /^(si|s|correcto|confirmo|exacto|asi es|perfecto|listo|ok|okey|okay|dale|claro|de acuerdo|todo bien|esta bien|todo correcto|esta correcto)\b(?!.*\b(pero|menos|excepto|no)\b)/;
const NIEGA = /^(no|n)\b/;
const EPS_TEXTO = { SALUD_TOTAL: "Salud Total", SOS: "SOS", OTRA: "Otra" } as const;
/** Un día sin respuesta del paciente cancela la solicitud sin terminar: lo siguiente que escriba empieza de cero. */
export const MINUTOS_CANCELACION = 24 * 60;
export const ALERTA_SIN_RESPUESTA: Extract<Accion, { tipo: "alerta" }> = {
  tipo: "alerta",
  codigo: "CANCELADA_SIN_RESPUESTA",
  detalle: "Pasó más de un día sin respuesta del paciente y la solicitud quedó sin terminar: el bot la canceló. Cerrarla.",
};
// «¿Con quién hablo?», «¿hablo con Diego?», «¿eres un robot?»
const QUIEN_ES = /\b(con quien (tengo el gusto|hablo|estoy hablando)|hablo con \w+|quien (es|habla|me escribe|eres)|(eres|es) un (robot|bot|maquina|asistente)|es automatico|hay alguien( ahi| alli)?)\b/;
// Saludos, solos o combinados («hola buen día», «buenas tardes, cómo está», «buenas señorita»).
const SALUDO =
  /^(?:(?:hola|holi|ola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|que tal|como esta|como estas|como estan|como le va|saludos|senorita|senor|senora|joven|doctora?|amig[oa])\s*)+$/;
// Disculpas sueltas: no son un dato; se repite el paso pendiente.
const DISCULPA = /^(perdon|perdone|disculpa|disculpe|disculpas|que pena|lo siento|pena con usted)( (senorita|senor|senora|joven))?$/;
const ME_EQUIVOQUE = /\bme (equivoque|confundi)\b/;
// Quejas por la demora o el servicio: se pide perdón y se avisa al equipo.
const QUEJA =
  /\b(pesimo|pesima|malisimo|terrible|horrible|mal servicio|nadie (me )?(responde|contesta|atiende|llama)|no (me )?contestan|llevo (\w+ )?(dias|semanas|meses|horas)( \w+)? esperando|desde hace (\w+ )?(dias|semanas|meses)|ya van (\w+ )?(dias|semanas)|que falta de respeto|no me (han|ha) (llamado|respondido|contestado|definido))\b/;
// No entiende qué se le pide.
const AYUDA = /^(no entiendo|no entendi|no le entiendo|no te entiendo|que|que es eso|como asi|ayuda|ayudame|ayudeme|explicame|expliqueme|no se que hacer|que hago|que debo hacer)$/;
// Cómo es el trámite («¿primero hay que pedir cita general?», «¿puedo ir directamente?»).
const PROCESO =
  /\bcomo es el (proceso|procedimiento|tramite|proceder)\b|\bcomo (funciona|se hace|es la cosa)\b|\b(cual|que) es el (proceso|procedimiento|tramite)\b|\bprimero (hay|tengo|debo|toca|se debe)\b|\bcita general\b|\b(puedo|podemos) (ir|llegar) directamente\b|\bcomo (hago|hacemos) para (pedir|sacar|solicitar)\b/;
// Ya tiene la cita (afirmación, no pregunta).
const YA_TIENE_CITA = /\bya (tengo|me (dieron|asignaron|agendaron|programaron)) (la |mi |una )?cita\b|\bya me (agendaron|programaron)\b/;
const UBICACION = /\b(donde (quedan|estan|queda|es|atienden|se encuentran)|direccion|ubicacion|como llego|en que (parte|barrio|sitio))\b/;
const COSTO = /\b(cuanto (cuesta|vale|cobran|es el valor)|precio|tarifa|copago|cuota moderadora|valor de la (consulta|cita|terapia))\b/;
const INMEDIATA = /\bpara (hoy|manana|ya)\b|\bhoy mismo\b|\bya mismo\b|\blo (mas|antes) pronto posible\b/;
const SEGUIR = /^(seguir|sigamos|seguimos|continuar|continuemos|continua|terminar|terminarla|la misma|esa|la actual)\b/;
const ALERTA_INCOMPLETA: Accion = {
  tipo: "alerta",
  codigo: "SOLICITUD_SIN_TERMINAR",
  detalle: "El paciente dejó esta solicitud sin terminar y empezó otra (otro paciente). Revisar si se completa o se descarta.",
};

function crear(estado: Estado, ctx: Contexto) {
  let datos: Datos = { ...estado.datos };
  const acciones: Accion[] = [];
  const partes: string[] = [];
  const cat = ctx.catalogo?.servicios.length ? ctx.catalogo : null;
  const docs = ctx.documentos ?? [];
  // Vista de la solicitud; antes de la aceptación, lo entendido vive en datos.pendiente.
  const sol: NonNullable<SolicitudContexto> = { ...(ctx.solicitud ?? {}), ...(datos.pendiente?.campos ?? {}) };
  // La edad sale de la fecha de nacimiento (escrita o leída por el OCR), nunca se pregunta.
  sol.fecha_nacimiento ??= (ctx.campos ?? []).find((c) => c.campo === "FECHA_NACIMIENTO" && c.confianza === "ALTA")?.valor_ocr ?? null;
  if (sol.fecha_nacimiento) sol.edad = edadEn(sol.fecha_nacimiento, ctx.ahora);

  const pend = () => (datos.pendiente = { ...(datos.pendiente ?? {}) });
  const guardar = (campos: CamposSolicitud) => {
    if (!Object.keys(campos).length) return;
    Object.assign(sol, campos);
    if (datos.solicitudCreada) acciones.push({ tipo: "actualizar", campos });
    else pend().campos = { ...(datos.pendiente?.campos ?? {}), ...campos };
  };
  const alertar = (a: Accion) => {
    if (datos.solicitudCreada) acciones.push(a);
    else pend().alertas = [...(datos.pendiente?.alertas ?? []), a];
  };
  /** El paciente aceptó (siguió después del aviso): se crea la solicitud con lo que ya se entendió. */
  let encolados = false; // documentos guardados antes de la aceptación que se mandan a leer ahora
  const aceptar = () => {
    if (datos.solicitudCreada) return;
    datos.solicitudCreada = true;
    acciones.push({ tipo: "crearSolicitud" });
    const p = datos.pendiente;
    delete datos.pendiente;
    if (p?.campos) acciones.push({ tipo: "actualizar", campos: p.campos });
    for (const mediaId of p?.medios ?? []) { acciones.push({ tipo: "encolar", mediaId, tipoDocumento: "DESCONOCIDO" }); encolados = true; }
    acciones.push(...(p?.alertas ?? []));
  };

  // ---------------------------------------------------------------- servicio elegido

  const recoleccion = () => estadoRecoleccion(sol, docs, ctx.campos ?? []);
  const leidos = new Set(docs.filter((d) => d.estado === "COMPLETADO").map((d) => d.tipo_documento));
  /** Faltan la cédula o el nombre (cuentan los que leyó el OCR). */
  const faltanDatos = (): string[] => {
    const r = estadoRecoleccion(sol, [{ tipo_documento: "DESCONOCIDO", estado: "COMPLETADO" }], ctx.campos ?? []);
    return r.tipo === "EN_REVISION" ? r.faltanDatos : [];
  };
  const documentosListos = () => leidos.has("PLAN") || (leidos.has("ORDEN") && leidos.has("HISTORIA"));

  /** Lo que leyó el OCR también dice el servicio y si es continuidad. */
  const deducir = () => {
    if (!datos.familia && sol.servicio_texto) {
      const f = detectarFamilia(normalizar(sol.servicio_texto));
      if (f) datos.familia = f;
    }
    if (!datos.modo && leidos.has("PLAN")) datos.modo = "TERAPIA";
    if (!datos.modo && leidos.has("ORDEN")) datos.modo = "CITA";
  };
  const servicio = (): ServicioCita | null =>
    cat && datos.familia ? (serviciosDe(cat, datos.familia, sol.eps, datos.modo)[0] ?? null) : null;
  const esEspecialista = () => !!datos.familia && !familiaDe(datos.familia).continuidad;
  const opciones = (s: ServicioCita) => (cat ? opcionesPaciente(franjasPara(cat, s, sol.edad), s.duracion_min) : []);

  // ---------------------------------------------------------------- qué falta

  const siguiente = (): Espera => {
    deducir();
    if (datos.tema === "CAMBIO") return faltanDatos().length ? "DATOS" : "NADA";
    const nadaAun = !datos.tema && !datos.modo && !datos.familia && !sol.servicio_texto && !sol.documento && !sol.nombre && !sol.eps && !docs.length;
    if (encolados || datos.pendiente?.medios?.length) return "DOCS"; // documentos recién enviados
    if (nadaAun && !datos.pendiente?.medios?.length) return "INTENCION";
    // Primero los documentos: el OCR lee los datos y el paciente los confirma; después se pregunta lo que falte.
    if (sol.eps === "OTRA") return faltanDatos().length ? "DATOS" : "CIERRE";
    if (!documentosListos() && !datos.documentosRevisa && !(datos.dijoListo && recoleccion().tipo === "EN_REVISION")) return "DOCS";
    if (recoleccion().tipo === "LEYENDO") return "DOCS";
    // Se confirma lo leído si hay a quién identificar (nombre o cédula); si no, se pregunta todo.
    if (datos.verificado === undefined) return sol.nombre || sol.documento || leido("NOMBRE") || leido("DOCUMENTO") ? "VERIFICAR" : "SIN_LECTURA";
    deducir();
    if (!datos.familia && !sol.servicio_texto) return "SERVICIO";
    if (datos.familia && familiaDe(datos.familia).continuidad && !datos.modo) return "MODO";
    if (!sol.eps || sol.eps === "SIN_DEFINIR") return "EPS";
    if (sol.eps === "OTRA") return faltanDatos().length ? "DATOS" : "CIERRE";
    const s = servicio();
    if (s && !sol.fecha_nacimiento && (s.por_grupo_edad || s.edad_minima != null)) return "EDAD";
    if (s && s.edad_minima != null && sol.edad != null && sol.edad < s.edad_minima) return "MENOR";
    if (datos.familia && esEspecialista() && cat && !s && !datos.especialistaAvisado) return "SIN_ESPECIALISTA";
    if (s && sol.servicio_cita_id !== s.id) guardar({ servicio_cita_id: s.id, servicio_texto: s.nombre });
    else if (!s && datos.familia && !sol.servicio_texto) guardar({ servicio_texto: familiaDe(datos.familia).nombre });
    if (datos.modo === "TERAPIA" && !sol.ultima_asistencia && !datos.sinFecha && !esEspecialista()) return "ULTIMA";
    if (s && opciones(s).length && datos.preferenciaDe !== s.id) return "PREFERENCIA";
    if (faltanDatos().length) return "DATOS";
    return "CONFIRMAR";
  };

  const pedirDocumentos = (): string => {
    if (encolados || datos.pendiente?.medios?.length) return encolados ? M.g.leyendoEnviados : M.g.documentoGuardado;
    const r = recoleccion();
    if (r.tipo === "LEYENDO") return M.g.leyendoEnviados;
    if (r.tipo === "EN_REVISION") return M.g.documentosRevisa;
    if (datos.modo === "TERAPIA") return M.g.pedirPlan;
    if (leidos.has("ORDEN")) return M.g.falta("la historia clínica completa");
    if (leidos.has("HISTORIA")) return M.g.falta("la orden médica");
    return datos.modo === "CITA" || esEspecialista() ? M.g.pedirDocumentos : M.g.pedirDocumentosPrimero;
  };

  const leido = (campo: string) => (ctx.campos ?? []).find((c) => c.campo === campo && c.confianza !== "BAJA")?.valor_ocr;
  /** Datos del paciente que hay después de leer los documentos (los llena el OCR si estaban vacíos). */
  const lineasLeidas = (): string[] => {
    const eps = sol.eps && sol.eps !== "SIN_DEFINIR" ? (sol.eps_texto ?? EPS_TEXTO[sol.eps as keyof typeof EPS_TEXTO]) : null;
    return [
      ...(sol.nombre ?? leido("NOMBRE") ? [`• Paciente: ${sol.nombre ?? leido("NOMBRE")}`] : []),
      ...(sol.documento ?? leido("DOCUMENTO") ? [`• Documento: ${sol.documento ?? leido("DOCUMENTO")}`] : []),
      ...(sol.fecha_nacimiento ? [`• Fecha de nacimiento: ${fechaCorta(sol.fecha_nacimiento)}`] : []),
      `• EPS: ${eps ?? "no la encontré; te la pregunto después"}`,
      `• Servicio: ${sol.servicio_texto ?? (datos.familia ? familiaDe(datos.familia).nombre : "no lo encontré; te lo pregunto después")}`,
    ];
  };

  const lineasResumen = (): string => {
    const tipos = [leidos.has("PLAN") && "plan de tratamiento", leidos.has("ORDEN") && "orden médica", leidos.has("HISTORIA") && "historia clínica"].filter((x): x is string => !!x);
    const lineas = [
      `• Paciente: ${sol.nombre ?? leido("NOMBRE") ?? "—"}`,
      `• Documento: ${sol.documento ?? leido("DOCUMENTO") ?? "—"}`,
      `• EPS: ${sol.eps_texto ?? EPS_TEXTO[sol.eps as keyof typeof EPS_TEXTO] ?? "—"}`,
      `• Servicio: ${sol.servicio_texto ?? "—"}`,
      ...(sol.fecha_nacimiento ? [`• Fecha de nacimiento: ${fechaCorta(sol.fecha_nacimiento)}`] : []),
      ...(sol.ultima_asistencia ? [`• Última terapia: ${sol.ultima_asistencia.split("-").reverse().join("/")}`] : []),
      ...(sol.preferencia_horario ? [`• Horario que prefieres: ${sol.preferencia_horario}`] : []),
      `• Documentos: ${tipos.length ? enumerar(tipos) : "los revisa el equipo"}`,
    ];
    return lineas.join("\n");
  };
  const resumen = (): string => M.g.confirmar(lineasResumen());

  const preguntar = (e: Espera): string => {
    const antes = datos.espera;
    datos.espera = e;
    switch (e) {
      case "INTENCION":
        return M.g.menu;
      case "SERVICIO": {
        const fams = cat ? familiasDisponibles(cat, sol.eps) : [];
        datos.opcionesServicio = fams;
        return fams.length ? M.g.servicio(fams.map((f) => familiaDe(f).nombre)) : M.servicio;
      }
      case "MODO":
        return M.g.modo(familiaDe(datos.familia!).nombre);
      case "EPS":
        return M.eps;
      case "EDAD":
        return M.g.fechaNacimiento;
      case "ULTIMA":
        return M.ultimaAsistencia;
      case "PREFERENCIA": {
        const s = servicio()!;
        datos.franjas = opciones(s);
        return M.preferenciaOpciones(s.nombre, s.duracion_min, datos.franjas);
      }
      case "DATOS": {
        const f = faltanDatos();
        return M.g.pedirDatos(enumerar(f.length ? f : ["el número de cédula", "el nombre completo"]));
      }
      case "DOCS": {
        // Ya los había pedido: no se repite el texto largo.
        const p = pedirDocumentos();
        return antes === "DOCS" && [M.g.pedirDocumentosPrimero, M.g.pedirDocumentos, M.g.pedirPlan].includes(p) ? M.g.anotadoDocs : p;
      }
      case "CONFIRMAR":
        return resumen();
      case "VERIFICAR":
        return M.g.verificar(lineasLeidas().join("\n"));
      case "CORREGIR":
        return M.g.queCorrijo;
      case "OFERTA":
        return M.g.oferta;
      default:
        return "";
    }
  };

  /** Avanza al siguiente paso y agrega su pregunta. Algunos pasos no preguntan: resuelven y siguen. */
  const avanzar = (): { cierre?: "COMPLETA" } => {
    for (let i = 0; i < 6; i++) {
      const e = siguiente();
      if (e === "MENOR") {
        const s = servicio()!;
        alertar({
          tipo: "alerta",
          codigo: "MENOR_EDAD_ESPECIALISTA",
          detalle: `El paciente tiene ${sol.edad} años y pidió ${s.nombre}, que no atiende a menores de ${s.edad_minima} años. El bot le indicó acudir a su EPS para que lo redirijan.`,
        });
        delete datos.familia;
        partes.push(M.g.menorEspecialista(s.edad_minima!));
        partes.push(preguntar("SERVICIO"));
        return {};
      }
      if (e === "SIN_ESPECIALISTA") {
        datos.especialistaAvisado = true;
        guardar({ servicio_texto: familiaDe(datos.familia!).nombre });
        alertar({
          tipo: "alerta",
          codigo: "ESPECIALISTA_OTRA_EPS",
          detalle: `El paciente pidió ${familiaDe(datos.familia!).nombre}, que en Agendas no está habilitado para su EPS. El bot le indicó que el equipo lo revisa.`,
        });
        partes.push(M.g.especialistaRevisa(familiaDe(datos.familia!).nombre));
        continue;
      }
      if (e === "SIN_LECTURA") {
        datos.verificado = false;
        if (docs.some((d) => d.estado === "COMPLETADO")) partes.push(M.g.nadaLeido);
        continue;
      }
      // Los datos leídos ya los confirmó: se registra con un resumen, sin volver a preguntar.
      if (e === "CONFIRMAR" && datos.verificado === true) {
        partes.push(M.g.registradaAsi(lineasResumen(), hayIlegibles(docs)));
        return { cierre: "COMPLETA" };
      }
      if (e === "CIERRE") {
        partes.push(M.g.cierreOtraEps);
        return { cierre: "COMPLETA" };
      }
      if (e === "NADA") {
        datos.espera = "NADA";
        partes.push(M.g.cambioListo);
        return {};
      }
      partes.push(preguntar(e));
      return {};
    }
    return {};
  };

  /** Horarios de la familia elegida, o la pregunta que hace falta para mostrarlos. */
  const informarHorarios = (): boolean => {
    deducir(); // «¿horarios para esa cita?»: el servicio puede venir de la orden leída
    if (!datos.familia) {
      const e = preguntar("SERVICIO");
      partes.push(M.g.horariosDeQue, e);
      return false;
    }
    const f = familiaDe(datos.familia);
    const lista = cat ? serviciosDe(cat, datos.familia, sol.eps, datos.modo) : [];
    // Si cada EPS tiene su propia agenda, primero se pregunta la EPS.
    if (!sol.eps && new Set(lista.map((s) => s.eps)).size > 1) {
      partes.push(preguntar("EPS"));
      return false;
    }
    if (cat && !lista.length && esEspecialista() && sol.eps === "SALUD_TOTAL") partes.push(M.g.especialistaRevisa(f.nombre));
    else if (!lista.length || lista.every((s) => !horariosDe(cat!, s, sol.edad).length)) partes.push(M.g.sinHorarios(f.nombre));
    else partes.push(M.g.horarios(lista.map((s) => ({ nombre: s.nombre, horarios: horariosDe(cat!, s, sol.edad) })).filter((x) => x.horarios.length)));
    datos.consulta = false;
    return true;
  };

  return {
    get datos() { return datos; },
    set datos(d: Datos) { datos = d; },
    sol, acciones, partes, cat, guardar, alertar, aceptar, siguiente, avanzar, preguntar, informarHorarios, servicio,
    faltanDatos, recoleccion, opciones, pedirDocumentos,
  };
}

/** «para Ana Pérez», «del documento 123» o «» : a quién es la solicitud actual. */
function deQuien(sol: NonNullable<SolicitudContexto>, ctx: Contexto): string {
  const leido = (campo: string) => (ctx.campos ?? []).find((c) => c.campo === campo && c.confianza !== "BAJA")?.valor_ocr;
  const nombre = sol.nombre ?? leido("NOMBRE");
  if (nombre) return `para *${nombre}*`;
  const doc = sol.documento ?? leido("DOCUMENTO");
  return doc ? `del documento *${doc}*` : "";
}

/** Huella corta de un texto: se guarda en el estado en lugar del texto (que trae datos del paciente). */
const huella = (texto: string) => {
  let h = 5381;
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const unir = (partes: string[]) => (partes.filter(Boolean).length ? [partes.filter(Boolean).join("\n\n")] : []);

// ------------------------------------------------------------------ mensaje del paciente

export function procesarGuiado(estado: Estado, entrada: Entrada, ctx: Contexto): Resultado {
  // Pidió un asesor: lo atiende el equipo y el bot ya no responde.
  if (estado.datos.asesorSolicitado) return { estado, respuestas: [], acciones: [] };
  // Un día sin respuesta con la solicitud sin terminar: se cancela y se empieza de cero.
  if (estado.paso !== "INICIO" && estado.paso !== "FINAL" && estado.datos.solicitudCreada
    && minutosDesde(estado.datos.ultimaEntrada ?? estado.datos.inicio, ctx.ahora) >= MINUTOS_CANCELACION) {
    const r = procesarGuiado(ESTADO_INICIAL, entrada, { ...ctx, solicitud: null, documentos: [], campos: [] });
    const [primera] = r.respuestas;
    const respuestas = !primera ? [] : primera.startsWith(M.saludo)
      ? [primera.replace(M.saludo, `${M.saludo}\n\n${M.g.canceladaPorTiempo}`)]
      : [`${M.g.canceladaPorTiempo}\n\n${primera}`];
    return { ...r, respuestas, acciones: [ALERTA_SIN_RESPUESTA, { tipo: "nuevaSolicitud" }, ...r.acciones] };
  }
  // Foto con texto al pie: se guarda la foto y el texto se atiende como un mensaje más (una sola respuesta).
  if (entrada.tipo === "media" && entrada.texto) {
    const r1 = procesarGuiado(estado, { tipo: "media", mediaId: entrada.mediaId }, ctx);
    const nuevos = r1.acciones.filter((a) => a.tipo === "encolar").map(() => ({ tipo_documento: "DESCONOCIDO", estado: "PENDIENTE" }) as const);
    const r2 = procesarGuiado(r1.estado, { tipo: "texto", texto: entrada.texto }, { ...ctx, documentos: [...(ctx.documentos ?? []), ...nuevos] });
    return { estado: r2.estado, respuestas: unir([...r1.respuestas, ...r2.respuestas]), acciones: [...r1.acciones, ...r2.acciones] };
  }
  const g = crear(estado, ctx);
  const { acciones, partes, sol } = g;
  const inicio = estado.paso === "INICIO";
  let paso = estado.paso;
  if (inicio) g.datos = { inicio: ctx.ahora };
  const datos = g.datos;
  const silencio = minutosDesde(datos.ultimaEntrada ?? datos.inicio, ctx.ahora);
  const eraCreada = datos.solicitudCreada === true;
  const esperaba = datos.espera;
  const fin = (): Resultado => {
    if (g.datos.espera && g.datos.espera !== "PREFERENCIA") delete g.datos.franjas;
    // Si el bot respondió algo, el próximo aviso de documentos se envía aunque se parezca al anterior.
    if (partes.some(Boolean)) {
      delete g.datos.ultimoAvisoDocs;
      g.datos.ultimaRespuesta = huella(partes.filter(Boolean).at(-1)!);
    }
    return { estado: { paso, datos: g.datos }, respuestas: unir(partes), acciones };
  };
  const avisar = (clave: "avisoFormato" | "avisoDocumentoExtra" | "avisoInmediata", texto: string): boolean => {
    if (minutosDesde(datos[clave], ctx.ahora) < MINUTOS_ESPERA) return false;
    datos[clave] = ctx.ahora;
    partes.push(texto);
    return true;
  };
  const cerrar = () => {
    paso = "FINAL";
    datos.completa = true;
    delete datos.espera;
  };
  const seguir = () => {
    if (paso === "FINAL") return;
    if (g.avanzar().cierre) cerrar();
  };
  if (!inicio) datos.ultimaEntrada = ctx.ahora;

  // --- Documentos, audios y otros formatos -------------------------------------------------
  if (entrada.tipo === "media") {
    if (inicio) {
      paso = "RECOLECTANDO";
      datos.pendiente = { medios: [entrada.mediaId] };
      partes.push(M.saludo, g.preguntar("DOCS"));
      return fin();
    }
    g.aceptar();
    acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "DESCONOCIDO" });
    if (paso === "FINAL" && silencio >= MINUTOS_ESPERA && avisar("avisoDocumentoExtra", M.documentoExtra)) {
      acciones.push({ tipo: "alerta", codigo: "DOCUMENTO_DESPUES_DE_COMPLETA", detalle: "El paciente envió otro documento con la solicitud ya completa. Revisar si es para otra cita (otra orden)." });
    }
    return fin(); // varias fotos seguidas: se responde una vez, cuando el OCR termina de leerlas
  }
  if (entrada.tipo !== "texto") {
    if (inicio) {
      paso = "RECOLECTANDO";
      partes.push(M.saludo, entrada.tipo === "audio" ? M.audio : "", g.preguntar("INTENCION"));
      return fin();
    }
    if (avisar("avisoFormato", entrada.tipo === "audio" ? M.audio : M.noSoportado) && paso !== "FINAL") seguir();
    return fin();
  }

  const texto = entrada.texto;
  const t = normalizar(texto);
  // «?» o «¿listo?» sueltos preguntan cómo va; no son una cortesía.
  const pregunta = esCortesia(t) && texto.includes("?");
  const cortesia = esCortesia(t) && !pregunta;
  if (inicio) {
    // «Gracias», «ok» o un emoji sueltos no abren una conversación nueva.
    if (cortesia) return { estado: ESTADO_INICIAL, respuestas: [], acciones: [] };
    paso = "RECOLECTANDO";
    partes.push(M.saludo);
  }

  // --- Cierres y pedidos que valen en cualquier momento --------------------------------------
  if (!inicio && !datos.solicitudCreada && esperaba !== "OFERTA" && (RECHAZO.test(t) || CANCELAR.test(t))) {
    return { estado: ESTADO_INICIAL, respuestas: [CANCELAR.test(t) ? M.cancelada : M.consentimientoRechazado], acciones: [] };
  }
  if (!inicio && CANCELAR.test(t)) {
    acciones.push(ALERTA_DESISTE, { tipo: "nuevaSolicitud" });
    return { estado: ESTADO_INICIAL, respuestas: [M.cancelada], acciones };
  }
  // «NUEVA» (o «sí» después de preguntar si es otro paciente): la actual queda guardada y se empieza otra.
  if (ES_NUEVA.test(t) && (paso === "FINAL" || datos.solicitudCreada || esperaba === "RETOMAR")) {
    if (paso !== "FINAL" && datos.solicitudCreada) acciones.push(ALERTA_INCOMPLETA);
    acciones.push({ tipo: "nuevaSolicitud" });
    const r = procesarGuiado(ESTADO_INICIAL, { tipo: "texto", texto: detectarIntencion(t) || /\d|\bpara\b/.test(t) ? texto : "cita nueva" }, { ...ctx, solicitud: null, documentos: [], campos: [] });
    return { ...r, acciones: [...acciones, ...r.acciones] };
  }
  // Se le preguntó si la cita es para otro paciente: SEGUIR (o «sí») sigue con la actual.
  if (esperaba === "RETOMAR") {
    delete datos.espera;
    if (SEGUIR.test(t) || CONFIRMA.test(t)) { seguir(); return fin(); }
  }
  // --- Preguntas y comentarios que no son un dato: se responden y se repite el paso pendiente ---
  const letras = t.replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const responderYSeguir = (texto: string) => {
    partes.push(texto);
    if (paso !== "FINAL") { delete datos.espera; seguir(); }
    return fin();
  };
  if (!inicio && QUIEN_ES.test(t)) return responderYSeguir(M.g.soyBot);
  if (QUEJA.test(t)) {
    if (!inicio) g.aceptar();
    g.alertar({ tipo: "alerta", codigo: "QUEJA_PACIENTE", detalle: "El paciente se quejó de la demora o del servicio. Revisar su caso y contactarlo." });
    return responderYSeguir(M.g.queja);
  }
  if (!inicio && AYUDA.test(letras)) return responderYSeguir(M.g.ayuda);
  if (!inicio && DISCULPA.test(letras)) { if (paso === "FINAL") return fin(); delete datos.espera; seguir(); return fin(); }
  if (!inicio && ME_EQUIVOQUE.test(t) && letras.split(" ").length <= 5) {
    if (["VERIFICAR", "CONFIRMAR"].includes(esperaba ?? "")) partes.push(g.preguntar("CORREGIR"));
    else if (paso !== "FINAL") { delete datos.espera; seguir(); }
    return fin();
  }
  if (YA_TIENE_CITA.test(t) && !texto.includes("?")) {
    if (eraCreada && paso !== "FINAL") acciones.push({ tipo: "alerta", codigo: "PACIENTE_YA_TIENE_CITA", detalle: "El paciente dice que ya tiene la cita asignada. Verificar y cerrar la solicitud si corresponde." });
    partes.push(M.g.yaTieneCita);
    return fin();
  }
  if (PROCESO.test(t)) return responderYSeguir(M.g.proceso);
  if (UBICACION.test(t)) return responderYSeguir(M.g.ubicacion);
  if (COSTO.test(t)) return responderYSeguir(M.g.costo);
  if (cortesia && !inicio && !(["CONFIRMAR", "VERIFICAR", "OFERTA"].includes(esperaba ?? "") && CONFIRMA.test(t)) &&!(esperaba === "DOCS" && /^listo/.test(t))) return fin();

  // Un saludo a mitad de la conversación: se repite el paso pendiente, sin «no te entendí».
  if (!inicio && paso !== "FINAL" && SALUDO.test(t.replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim())) {
    delete datos.espera;
    seguir();
    return fin();
  }

  // --- Qué dice el mensaje -------------------------------------------------------------------
  const numero = /^(?:opcion |la |el )?(\d{1,2})$/.exec(t) ? Number(/(\d{1,2})$/.exec(t)![1]) : null;
  const corrige = esCorreccion(t) || PARA_PACIENTE.test(t) || esperaba === "CONFIRMAR" || esperaba === "VERIFICAR" || esperaba === "CORREGIR";
  let intencion = detectarIntencion(t) ?? (pregunta ? "ESTADO" : null);
  if (CAMBIO_CITA.test(t) || (inicio && CANCELAR.test(t))) intencion = "CAMBIO";
  let entendido = false;
  let eligioServicio = false;

  if ((PIDE_PERSONA.test(t) && !/\b(la|mi|el|su) asesora? (de|del)\b/.test(t)) || (esperaba === "INTENCION" && numero === 5)) {
    // Desde aquí lo atiende el equipo: el bot no vuelve a responder en este número hasta que se
    // cierre la solicitud (al cerrarla se borra la conversación). La solicitud se crea para que el
    // equipo vea la alerta.
    g.aceptar();
    g.alertar(ALERTA_PERSONA);
    datos.asesorSolicitado = ctx.ahora;
    partes.push(M.persona);
    return fin();
  }
  // Pide para una persona más con datos ya dados: no se mezclan; se registra aparte con NUEVA.
  if ((sol.documento || sol.nombre) && OTRO_PACIENTE.test(t)) {
    if (paso === "FINAL") partes.push(M.solicitudCompleta);
    else { datos.espera = "RETOMAR"; partes.push(M.g.otroPaciente(deQuien(sol, ctx))); }
    return fin();
  }
  if (esperaba === "INTENCION" && numero !== null) {
    intencion = numero === 1 ? "CITA" : numero === 2 ? "TERAPIA" : numero === 3 ? "HORARIOS" : numero === 4 ? "CAMBIO" : intencion;
  }

  // Servicio
  if (esperaba === "SERVICIO" && numero !== null && datos.opcionesServicio?.[numero - 1]) {
    datos.familia = datos.opcionesServicio[numero - 1] as Familia;
    eligioServicio = true;
  } else {
    const f = detectarFamilia(t);
    if (f && (!datos.familia || corrige || esperaba === "SERVICIO" || intencion === "HORARIOS")) {
      if (f !== datos.familia) { delete datos.preferenciaDe; delete datos.especialistaAvisado; }
      datos.familia = f;
      eligioServicio = true;
    } else if (f) entendido = true;
  }
  if (esperaba === "SERVICIO" && !eligioServicio && !g.cat && t.length >= 3 && !intencion) {
    g.guardar({ servicio_texto: texto.trim().slice(0, 120) });
    entendido = true;
  }
  if (eligioServicio) entendido = true;
  // «Es para mi mamá»: se entiende; sus datos llegan con los documentos o se preguntan después.
  if (PARA_PACIENTE.test(t)) entendido = true;
  // «Para hoy» / «para mañana»: se aclara una vez que el equipo asigna según disponibilidad.
  if (INMEDIATA.test(t) && !/\b(en la|por la) manana\b/.test(t)) avisar("avisoInmediata", M.g.sinInmediata);
  if (paso !== "FINAL") {
    // Primera vez o continuidad
    if (esperaba === "MODO" && (numero === 1 || /primera|nueva|nunca|valoracion|no\b/.test(t))) { datos.modo = "CITA"; entendido = true; }
    else if (esperaba === "MODO" && (numero === 2 || /ya |segu|contin|si\b/.test(t))) { datos.modo = "TERAPIA"; entendido = true; }
    else if (intencion === "TERAPIA") datos.modo = "TERAPIA";
    else if (!datos.modo && (/\b(valoracion|primera vez|cita nueva|control)\b/.test(t) || (esperaba === "INTENCION" && numero === 1))) datos.modo = "CITA";
  }
  // EPS
  const epsOtra = epsNoAtendida(t);
  const eps = detectarEps(t) ?? (esperaba === "EPS" ? (numero === 1 ? "SALUD_TOTAL" : numero === 2 ? "SOS" : null) : null);
  if (eps && eps !== sol.eps && (!sol.eps || sol.eps === "SIN_DEFINIR" || corrige || esperaba === "EPS")) {
    g.guardar({ eps, eps_texto: EPS_TEXTO[eps] });
    delete datos.especialistaAvisado;
    entendido = true;
  } else if (eps) entendido = true;
  else if ((epsOtra || (esperaba === "EPS" && (numero === 3 || t === "otra"))) && sol.eps !== "OTRA") {
    g.guardar({ eps: "OTRA", eps_texto: epsOtra ?? "Otra" });
    g.alertar(ALERTA_EPS);
    partes.push(M.epsFueraDeAlcance);
    entendido = true;
  }
  // Edad
  // Fecha de nacimiento (no se pregunta ni se toma la edad): la edad se calcula de ella.
  const edad = esperaba === "ULTIMA" ? null : detectarFechaNacimiento(texto, ctx.ahora, esperaba === "EDAD" || esperaba === "CORREGIR");
  if (edad !== null && (!sol.fecha_nacimiento || corrige || esperaba === "EDAD")) { g.guardar({ fecha_nacimiento: edad, edad: edadEn(edad, ctx.ahora) }); entendido = true; }
  // Última terapia
  if (esperaba === "ULTIMA") {
    if (NO_SE.test(t) || t === "no recuerdo") {
      datos.sinFecha = true;
      entendido = true;
      g.alertar({ tipo: "alerta", codigo: "CONTINUIDAD_SIN_FECHA", detalle: "El paciente no recuerda la fecha de su última terapia. Verificarla antes de agendar la continuidad." });
    } else {
      const fecha = interpretarUltimaAsistencia(texto, ctx.ahora);
      if (fecha) {
        entendido = true;
        g.guardar({ ultima_asistencia: fecha });
        const dias = diasDesde(fecha, ctx.ahora);
        if (dias > DIAS_MAX_INASISTENCIA) {
          g.aceptar();
          acciones.push(
            { tipo: "alerta", codigo: "CONTINUIDAD_VENCIDA", detalle: `Última asistencia hace ${dias} días (máximo ${DIAS_MAX_INASISTENCIA}). El bot le indicó ir a medicina general de su EPS para renovar órdenes y documentos.` },
            { tipo: "nuevaSolicitud" },
          );
          return { estado: ESTADO_INICIAL, respuestas: [M.continuidadVencida(dias)], acciones };
        }
      }
    }
  }
  // Horario preferido
  const s0 = g.servicio();
  if (esperaba === "PREFERENCIA" && s0 && numero !== null && datos.franjas) {
    const n = numero;
    if (n >= 1 && n <= datos.franjas.length + 1) {
      g.guardar({ preferencia_horario: n > datos.franjas.length ? "Cualquier horario" : datos.franjas[n - 1] });
      datos.preferenciaDe = s0.id;
      entendido = true;
    }
  } else if (s0 && g.cat && (esperaba === "PREFERENCIA" || esperaba === "CORREGIR" || esCorreccion(t) || /\b(horario|prefiero|me (sirve|queda|conviene))\b/.test(t)) && !intencion) {
    const p = detectarPreferencia(t, g.cat, s0, sol.edad) ?? (esperaba === "PREFERENCIA" && NIEGA.test(t) ? { texto: "Cualquier horario", disponible: true } : null);
    if (p?.disponible) {
      g.guardar({ preferencia_horario: p.texto });
      datos.preferenciaDe = s0.id;
      partes.push(M.g.preferenciaAnotada(p.texto));
      entendido = true;
    } else if (p) {
      partes.push(M.g.horarioNoDisponible(s0.nombre));
      entendido = true;
      if (esperaba === "CORREGIR" || esperaba === "CONFIRMAR") delete datos.preferenciaDe;
    }
  }
  // Servicio escrito por el paciente al corregirlo («el servicio es …»): se toma tal cual.
  const valorServicio = /\bservicio\s+(?:correcto\s+)?(?:es|seria|sería)(?=[\s:])\s*:?\s*(.{3,})$/i.exec(texto.trim())?.[1]
    ?? (esperaba === "CORREGIR" && datos.corrigiendo === "servicio" && numero === null && t.length >= 3 && !NIEGA.test(t)
      && intencion !== "HORARIOS" && intencion !== "CAMBIO" && intencion !== "ESTADO" ? texto.trim() : null);
  let corrigioServicio = false;
  if (valorServicio && paso !== "FINAL") {
    const f = detectarFamilia(normalizar(valorServicio));
    if (f) datos.familia = f;
    g.guardar({ servicio_texto: valorServicio.replace(/[.\s]+$/, "").slice(0, 120) });
    delete datos.corrigiendo;
    if (esperaba === "CORREGIR") delete datos.espera;
    eligioServicio = entendido = corrigioServicio = true;
  }
  // Cédula y nombre
  let numeros = sol.documento && !corrige ? [] : extraerDocumentos(texto);
  if (corrige && sol.documento) numeros = numeros.filter((d) => d !== sol.documento);
  if (numeros.length > 1) { partes.push(M.documentoAmbiguo); entendido = true; }
  const doc = numeros.length === 1 ? numeros[0] : null;
  // Sin «me llamo…» ni cédula al lado, una línea suelta solo es un nombre si se está pidiendo el nombre.
  const puedeSerNombre = !corrigioServicio && tieneMarcadorNombre(texto) || numeros.length > 0 || esperaba === "DATOS" || esperaba === "DOCS" || esperaba === "CORREGIR" || (esperaba === undefined && !inicio);
  let leido = !puedeSerNombre || (sol.nombre && !corrige) ? null : extraerNombre(texto);
  if (!sol.nombre && datos.nombreParcial && leido && leido.split(" ").length <= 2 && clave1(leido) !== clave1(datos.nombreParcial)) {
    leido = extraerNombre(`${datos.nombreParcial} ${leido}`) ?? leido;
  }
  if (leido) delete datos.nombreParcial;
  const pila = !sol.nombre && !leido && puedeSerNombre && !entendido ? extraerNombreDePila(texto) : null;
  if (pila) { datos.nombreParcial = pila; if (esperaba === "DATOS") { partes.push(M.g.faltanApellidos(pila)); entendido = true; } else if (esperaba === "DOCS") entendido = true; }
  const nombre = leido && leido !== sol.nombre ? leido : null;
  if (doc || nombre) {
    const habia = (doc && sol.documento) || (nombre && sol.nombre);
    g.guardar({ ...(doc ? { documento: doc } : {}), ...(nombre ? { nombre } : {}) });
    entendido = true;
    if (paso === "FINAL") {
      partes.push(M.datoCorregido);
      acciones.push({ tipo: "alerta", codigo: "DATO_CORREGIDO", detalle: "El paciente corrigió la cédula o el nombre con la solicitud ya completa. Verificar los datos." });
      return fin();
    }
    if (habia && esperaba !== "CONFIRMAR" && esperaba !== "VERIFICAR" && esperaba !== "CORREGIR") partes.push(M.datoCorregido);
  }

  // --- Dice qué dato está mal sin dar el valor: se pregunta ese dato ----------------------------
  const campoMal = !doc && !nombre && !eps && !eligioServicio && edad === null
    ? (/\bnacimiento\b/.test(t) ? "nacimiento" : /\b(nombre|paciente|apellidos?)\b/.test(t) ? "nombre" : /\b(cedula|documento|identificacion)\b/.test(t) ? "documento" : /\beps\b/.test(t) ? "eps" : /\bservicio\b/.test(t) ? "servicio" : null)
    : null;
  if (campoMal && (["VERIFICAR", "CONFIRMAR", "CORREGIR"].includes(esperaba ?? "") || paso === "FINAL" || esCorreccion(t) || /\b(mal|malo|mala|equivocad[oa]|error|incorrect[oa])\b/.test(t))) {
    datos.espera = "CORREGIR";
    datos.corrigiendo = campoMal;
    partes.push(M.g.corregirCampo[campoMal]);
    return fin();
  }

  // --- Solicitud ya registrada ---------------------------------------------------------------
  if (paso === "FINAL") {
    if (intencion === "CAMBIO") { acciones.push(ALERTA_CAMBIO_CITA); partes.push(M.cambioCita); }
    else if (intencion === "HORARIOS") g.informarHorarios();
    else if (intencion === "REQUISITOS") partes.push(M.g.requisitos);
    else if (esperaba === "SERVICIO" || esperaba === "EPS") { if (datos.consulta) g.informarHorarios(); }
    else if (esperaba === "CORREGIR" && entendido && !partes.length) {
      partes.push(M.datoCorregido);
      acciones.push({ tipo: "alerta", codigo: "DATO_CORREGIDO", detalle: "El paciente corrigió un dato con la solicitud ya completa. Verificar los datos." });
      delete datos.espera;
    } else if (!partes.length) partes.push(sol.eps === "OTRA" ? M.g.cierreOtraEps : M.solicitudCompleta);
    return fin();
  }

  // --- Información: se responde sin crear la solicitud -----------------------------------------
  const consulta = intencion === "HORARIOS" || datos.consulta === true;
  // Pidió horarios, se le mostró la lista y su servicio no está: no se repite la misma lista.
  if (consulta && esperaba === "SERVICIO" && !eligioServicio && numero === null && datos.consulta) {
    datos.consulta = false;
    delete datos.espera;
    partes.push(M.g.servicioNoEnLista);
    if (eraCreada) seguir();
    else partes.push(g.preguntar("INTENCION"));
    return fin();
  }
  if (consulta) {
    datos.consulta = true;
    if (!g.informarHorarios()) return fin();
    if (eraCreada || datos.tema === "CITA") seguir();
    else partes.push(g.preguntar("OFERTA"));
    return fin();
  }
  if (intencion === "REQUISITOS") {
    partes.push(M.g.requisitos);
    if (eraCreada) seguir();
    else partes.push(g.preguntar(datos.familia ? "OFERTA" : "INTENCION"));
    return fin();
  }
  if (intencion === "ESTADO" && !eligioServicio && !doc && !nombre) {
    if (!eraCreada) partes.push(M.g.estadoSinSolicitud, inicio || esperaba === "INTENCION" ? g.preguntar("INTENCION") : g.preguntar(esperaba ?? "INTENCION"));
    else { if (g.siguiente() !== "NADA") partes.push(M.g.vasAsi); delete datos.espera; seguir(); } // repite el paso completo
    return fin();
  }
  if (esperaba === "OFERTA") {
    if (NIEGA.test(t)) { partes.push(M.g.sinProblema); datos.espera = "INTENCION"; return fin(); }
    if (CONFIRMA.test(t) || /\b(quiero|solicitar|pedir|agendar)\b/.test(t)) { datos.tema = "CITA"; entendido = true; }
    else if (cortesia) return fin();
  }

  if (intencion === "CAMBIO") {
    entendido = true;
    datos.tema = "CAMBIO";
    if (!inicio) g.aceptar();
    g.alertar(ALERTA_CAMBIO_CITA);
    partes.push(M.cambioCita);
  } else if (intencion === "CITA" || intencion === "TERAPIA") {
    entendido = true;
    datos.tema = "CITA";
  }

  // --- Confirmación --------------------------------------------------------------------------
  if (esperaba === "CONFIRMAR" && CONFIRMA.test(t) && !doc && !nombre && !eps && !eligioServicio && edad === null) {
    cerrar();
    partes.push(hayIlegibles(ctx.documentos ?? []) ? M.g.registradaConIlegible : M.g.registrada);
    return fin();
  }
  // Datos leídos de los documentos: SÍ los da por buenos; NO pide qué corregir (y se vuelven a mostrar).
  // «Sí, pero ¿de qué es la cita?»: el «pero» no niega si no señala un dato (eso lo atendió campoMal).
  if (esperaba === "VERIFICAR" && (CONFIRMA.test(t) || /^(si|s|correcto|ok|listo)\b/.test(t)) && !doc && !nombre && !eps && !eligioServicio && edad === null) {
    datos.verificado = true;
    entendido = true;
  }
  if ((esperaba === "CONFIRMAR" || esperaba === "VERIFICAR") && NIEGA.test(t) && !entendido && !NO_TENGO.test(t)) {
    partes.push(g.preguntar("CORREGIR"));
    return fin();
  }
  // --- Documentos que no tiene o que el equipo revisa ------------------------------------------
  if (NO_TENGO.test(t)) {
    // «Tengo la orden pero no la historia»: falta el documento que va después del «no».
    const falta = /\bno (?:tengo |la tengo |lo tengo )?(?:la |el )?(orden|historia|plan)\b/.exec(t)?.[1]
      ?? /\b(orden|historia|plan)\b/.exec(t)?.[1];
    const guia = falta === "orden" ? M.faltaOrden : falta === "historia" ? M.faltaHistoria : falta === "plan" ? (datos.modo === "TERAPIA" ? M.faltaPlan : M.sinPlan) : null;
    if (guia) {
      partes.push(guia);
      if (esperaba === "DOCS") return fin();
      entendido = true;
    }
  }
  if (esperaba === "DOCS") {
    if (!pregunta && (/^(listo|ya|eso es todo|ya envie todo|es todo)\b/.test(t) || CONFIRMA.test(t))) {
      entendido = true;
      datos.dijoListo = true;
      if (g.recoleccion().tipo === "EN_REVISION") datos.documentosRevisa = true;
    }
    if (ANUNCIA_ENVIO.test(t)) { partes.push(M.g.espero); return fin(); }
  }
  // «Ahorita se las envío» en otro paso: se le espera, sin «no te entendí».
  if (!entendido && !inicio && ANUNCIA_ENVIO.test(t)) { partes.push(M.g.espero); return fin(); }

  // --- Aceptación: siguió después del aviso con algo concreto -----------------------------------
  if (!inicio && entendido) g.aceptar();

  // «Se ve en la foto»: el dato no se pudo leer (p. ej. escrito a mano); se pide escrito.
  if (!entendido && !inicio && REFIERE_FOTO.test(t)) {
    entendido = true;
    partes.push(M.g.noLoLeo);
    delete datos.espera;
  }
  // «No» cuando se piden el nombre y la cédula: se explica por qué hacen falta.
  if (!entendido && !inicio && esperaba === "DATOS" && NIEGA.test(t)) {
    entendido = true;
    partes.push(M.g.datosNecesarios);
    delete datos.espera;
  }

  if (!entendido && !inicio) {
    datos.fallos = (datos.fallos ?? 0) + 1;
    partes.push(datos.fallos >= 2 ? M.g.noEntiendoPersona : M.g.noEntiendo);
  } else datos.fallos = 0;
  if (eligioServicio && !corrigioServicio && datos.familia && !consulta && !FAMILIAS.some((f) => partes.join().includes(f.nombre))) partes.push(M.g.claro(familiaDe(datos.familia).nombre));
  seguir();
  return fin();
}

// ------------------------------------------------------------------ el OCR terminó de leer

/** Respuesta única cuando ya no quedan documentos por leer. Vacía si no hay nada nuevo que decir. */
export function despuesDeDocumentos(estado: Estado, ctx: Contexto): Resultado {
  if (estado.paso !== "RECOLECTANDO" || (ctx.documentos ?? []).some((d) => d.estado === "PENDIENTE" || d.estado === "EN_PROCESO")) {
    return { estado, respuestas: [], acciones: [] };
  }
  const g = crear(estado, ctx);
  const tipos = new Set((ctx.documentos ?? []).filter((d) => d.estado === "COMPLETADO").map((d) => d.tipo_documento));
  const nombres = [tipos.has("ORDEN") && "la orden médica", tipos.has("HISTORIA") && "la historia clínica", tipos.has("PLAN") && "el plan de tratamiento"].filter((x): x is string => !!x);
  if (nombres.length) g.partes.push(M.g.recibi(enumerar(nombres)));
  else if (tipos.size) g.partes.push(M.g.recibiOtro);
  if (hayIlegibles(ctx.documentos ?? [])) g.partes.push(M.g.unaNoSeLee);
  const previas = g.partes.length;
  const { cierre } = g.avanzar();
  const aviso = g.partes.filter(Boolean).join("\n\n");
  // El paciente acaba de recibir esa misma pregunta (escribió mientras se leía la última foto):
  // repetirla segundos después es ruido.
  const pregunta = g.partes.slice(previas).filter(Boolean);
  if (!cierre && pregunta.length && huella(pregunta.at(-1)!) === g.datos.ultimaRespuesta) {
    return { estado: { paso: "RECOLECTANDO", datos: g.datos }, respuestas: [], acciones: g.acciones };
  }
  // La misma respuesta dos veces seguidas (páginas que se leen una por una) no se repite.
  if (aviso === g.datos.ultimoAvisoDocs) return { estado, respuestas: [], acciones: [] };
  g.datos.ultimoAvisoDocs = aviso;
  if (cierre) { g.datos.completa = true; delete g.datos.espera; }
  return { estado: { paso: cierre ? "FINAL" : "RECOLECTANDO", datos: g.datos }, respuestas: aviso ? [aviso] : [], acciones: g.acciones };
}
