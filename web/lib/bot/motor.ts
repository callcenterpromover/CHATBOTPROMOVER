// Motor de la conversación del bot (documento 03). Función pura: recibe el estado y un mensaje y
// devuelve el nuevo estado, las respuestas y las acciones a aplicar. No toca la base ni la red,
// para poder probarlo completo.
//
// Reglas que no se rompen: una pregunta a la vez, nunca confirmar citas, no inventar datos y no
// recibir documentos antes de la autorización.

import { franjasPara, opcionesPaciente, serviciosPara, type Catalogo, type ServicioCita } from "../horarios";
import { claseServicio, diasDesde, DIAS_MAX_INASISTENCIA, interpretarUltimaAsistencia, requiereHistoria, requiereOps } from "./flujo";
import { M } from "./mensajes";
import { MINUTOS_ESPERA, enumerar, esPreguntaDeEstado, estadoRecoleccion, extraerDocumentos, extraerNombre, extraerNombreDePila, hayIlegibles, minutosDesde, type CampoLeido, type DocumentoRecibido } from "./recoleccion";

export type Canal = "whatsapp";

export type Entrada =
  | { tipo: "texto"; texto: string }
  | { tipo: "media"; mediaId: string }
  | { tipo: "audio" }
  | { tipo: "otro" };

export type TipoDocumento = "ORDEN" | "HISTORIA" | "PLAN" | "AUTORIZACION" | "DESCONOCIDO";

export type Paso =
  | "INICIO"
  | "CONSENTIMIENTO"
  | "DOCUMENTO"
  | "CONFIRMAR_DOCUMENTO"
  | "NOMBRE"
  | "EPS"
  | "EPS_OTRA"
  | "SERVICIO"
  | "ESPECIALISTA"
  | "EDAD"
  | "ORDEN"
  | "HISTORIA"
  | "OPS"
  | "TERAPIA_PREVIA" // paso anterior al flujo por tipo; las conversaciones que iban ahí siguen
  | "ULTIMA_ASISTENCIA"
  | "PLAN"
  | "PREFERENCIA"
  | "FACTORES"
  | "RECOLECTANDO" // flujo corto: el paciente envía todo de una vez
  | "FINAL";

export type Datos = {
  inicio?: string; // primer mensaje: inicia el contador de espera (RB-067)
  canal?: Canal;
  documentoPorConfirmar?: string;
  paginas?: number;
  opciones?: number[]; // IDs de servicio del último menú mostrado (0 = "Especialistas")
  franjas?: string[]; // franjas ofrecidas en la pregunta de preferencia
  planRecibido?: boolean; // el paciente envió el plan antes de que se lo pidiéramos
  solicitudCreada?: boolean; // flujo corto: la solicitud se crea con el primer mensaje después del saludo
  recordado?: string; // flujo corto: último aviso de lo que falta
  ultimaEntrada?: string; // flujo corto: último mensaje del paciente (30 min de silencio = conversación terminada)
  completa?: boolean; // flujo corto: llegó todo
  avisoFormato?: string; // último aviso de «solo texto, fotos y PDF» (no se repite en 30 min)
  avisoReenvio?: string; // último pedido de reenviar un documento ilegible (lo escribe servicio.ts)
  recordatorios?: number; // flujo corto: cuántas veces se le dijo lo que falta (tope MAX_RECORDATORIOS)
  nombreParcial?: string; // una sola palabra de nombre («Juan»): se une al apellido del mensaje siguiente
  avisoDocumentoExtra?: string; // último aviso por un documento enviado con la solicitud ya completa
  avisoCambioCita?: string; // último aviso por «cancelar/cambiar la cita del martes» (cita ya asignada)
  otroPaciente?: string; // último aviso de «primero terminamos esta solicitud» (otro familiar)
  avisoSinDocumento?: string; // última orientación por «no tengo la orden/historia/plan» (no se repite en 30 min)
  avisoPersona?: string; // última respuesta a «quiero hablar con un asesor» (no se repite en 30 min)
  // Lo que el paciente mandó en el primer mensaje, antes de leer el aviso de tratamiento de datos.
  // Se aplica a la solicitud solo si continúa la conversación (la aceptación); si no, no se usa.
  pendiente?: { documento?: string; nombre?: string; medios?: string[]; pidioPersona?: boolean; cambioCita?: boolean; epsOtra?: string };
  avisoEps?: string; // último aviso de «solo atendemos Salud Total y SOS»
};

const OPCION_ESPECIALISTAS = 0;

export type Estado = { paso: Paso; datos: Datos };

export type CamposSolicitud = {
  documento?: string;
  nombre?: string;
  eps?: "SALUD_TOTAL" | "SOS" | "OTRA";
  eps_texto?: string;
  servicio_texto?: string;
  servicio_cita_id?: number;
  edad?: number;
  terapia_previa?: "SI" | "NO" | "NO_SABE";
  ultima_asistencia?: string;
  plan_estado?: "REQUERIDO_PENDIENTE";
  autorizacion_estado?: "NO_RECIBIDA";
  preferencia_horario?: string;
  factores?: string[];
  factores_origen?: "DECLARADO";
};

export type Accion =
  | { tipo: "crearSolicitud" }
  | { tipo: "nuevaSolicitud" }
  | { tipo: "actualizar"; campos: CamposSolicitud }
  | { tipo: "encolar"; mediaId: string; tipoDocumento: TipoDocumento }
  | { tipo: "alerta"; codigo: string; detalle: string };

export type SolicitudContexto = {
  documento?: string | null;
  nombre?: string | null;
  eps?: string | null;
  eps_texto?: string | null;
  servicio_texto?: string | null;
  servicio_cita_id?: number | null;
  edad?: number | null;
  historia_estado?: string | null;
  ultima_asistencia?: string | null;
  plan_estado?: string | null;
  autorizacion_estado?: string | null;
} | null;

/** `catalogo` viene del panel Agendas; sin él (o sin servicios) el bot pide servicio y horario en texto libre. */
/** `documentos`: lo que ya se recibió para la solicitud (flujo corto); `campos`: lo que el OCR leyó de ellos. */
export type Contexto = { ahora: string; solicitud: SolicitudContexto; catalogo?: Catalogo | null; documentos?: DocumentoRecibido[]; campos?: CampoLeido[] };

export type Resultado = { estado: Estado; respuestas: string[]; acciones: Accion[] };

export const ESTADO_INICIAL: Estado = { paso: "INICIO", datos: {} };

// ------------------------------------------------------------------ utilidades de texto

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[*_~¡!¿?.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SI = /^(si|s|claro|acepto|autorizo|de acuerdo|ok|okay|dale|listo si|si acepto|si autorizo|si senor|si senora)$/;
const NO = /^(no|n|no acepto|no autorizo|no gracias)$/;
const NO_SE = /^(no se|no sabe|no recuerdo|no me acuerdo|no estoy segur[oa]|ns)$/;
const NO_TENGO = /\bno (la |lo |las |los )?tengo\b|\bno tengo (orden|ops|plan|historia)\b/;

// Pedir una persona (flujo corto). Más estricto que la regla del flujo por pasos: «para otra persona» no cuenta.
const PIDE_PERSONA = /\b(asesor|asesora|humano|agente|operador|operadora|hablar con (alguien|una persona))\b/;
// El paciente corrige un dato que ya dio.
const MAX_RECORDATORIOS = 3;
/** Primera palabra sin tildes ni mayúsculas, para comparar nombres. */
const clave1 = (nombre: string) => normalizar(nombre).split(" ")[0];
// El paciente corrige un dato: palabras claras de corrección, o «perdón/error» junto al dato que corrige.
// «Disculpe, mi hija también necesita…» no es una corrección.
const CORRIGE = /\bsino\b|\bno es \d|\b(me equivoque|equivocad[oa]|corrijo|correccion|corregir|corrige|la correcta|el correcto|no es ese|esta mal|era mal)\b/;
const CORRIGE_SUAVE = /\b(perdon|disculp\w*|error|en realidad)\b/;
const MENCIONA_DATO = /\b(cedula|documento|numero|nombre|apellidos?|ti|tarjeta)\b/;
const esCorreccion = (t: string) => CORRIGE.test(t) || (CORRIGE_SUAVE.test(t) && MENCIONA_DATO.test(t));
// La cita es para otra persona distinta de quien escribe: sus datos reemplazan los que ya estaban
// (la mamá escribió primero su propia cédula).
const PARA_PACIENTE =
  /\b(la cita es para|el paciente es|la paciente es|para mi (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe))\b/;
// Pide para una persona más («mi hija también necesita»): se registra aparte, con NUEVA.
const OTRO_PACIENTE =
  /\b(tambien|ademas)\b.*\b(mi|su) (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe|familiar)\b|\b(mi|su) (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe)\b.*\b(tambien|ademas)\b|\botra (cita|solicitud) para\b|\botro paciente\b|\botra persona\b/;
// Pide una solicitud nueva: «NUEVA», «nueva solicitud por favor…», «otra solicitud».
// «Nueva EPS» es el nombre de una EPS, no el comando.
const ES_NUEVA = /^nueva\b(?! eps)|\bnueva solicitud\b|\botra solicitud\b/;
// Anuncia que va a enviar algo («aquí va la orden»): no se le recuerda lo que falta en ese momento.
const ANUNCIA_ENVIO =
  /\b(aqui va|ahi va|aqui van|ahi van|te envio|les envio|le envio|te mando|les mando|le mando|adjunto|ya (la|lo|las|los) (mando|envio)|enseguida (la|lo|las|los) (mando|envio))\b/;
// Cancelar o cambiar una cita ya asignada: no es desistir de esta solicitud; lo atiende el equipo.
const CAMBIO_CITA =
  /\b(cancelar|cancelo|cambiar|mover|reprogramar|aplazar)( la| mi)? cita (del|de el|para el|que tengo|asignada|programada)\b|\breprogram\w*\b/;


// Desistir: la palabra sola o una frase clara («ya no quiero la cita», «desisto de la cita», «cancelen
// la solicitud»). «Ya no me duele tanto» no cuenta.
const CANCELAR_FRASE =
  /^(cancelar|cancela|cancelo|cancelen|ya no|desisto|no quiero continuar)$|\bdesisto\b|\b(cancelar|cancela|cancelo|cancelen|anular|anulen)( la| mi)? (cita|solicitud)\b|\bya no (quiero|necesito|requiero|voy a necesitar)( la| una| mi)? (cita|solicitud|terapia|terapias)\b|\bno (quiero|necesito) (continuar|seguir)( con (la|el|mi) (solicitud|proceso|cita|tramite))?$/;
// Si la frase sigue con otra cosa («…y pedir otra», «…les mando la nueva») no es desistir.
const SIGUE = /\b(y pedir|pedir otra|otra cita|les mando|les envio|te mando|te envio|la nueva|el nuevo|nueva orden)\b/;
// La frase puede venir sola o como un trozo entre comas («Ya no, cancelar»).
const CANCELAR = {
  test: (t: string) =>
    [t, ...t.split(/[,;]/).map((p) => p.trim())].some((p) => CANCELAR_FRASE.test(p)) &&
    !SIGUE.test(t) &&
    !CAMBIO_CITA.test(t) &&
    !PIDE_PERSONA.test(t), // «No quiero seguir, pásame con un asesor»: pide una persona, no desiste
};
// Respuesta negativa al aviso de tratamiento de datos (antes de que exista la solicitud).
const RECHAZO = /^(no|n|no acepto|no autorizo|no gracias|no quiero|no estoy de acuerdo)$/;
const ALERTA_DESISTE: Accion = { tipo: "alerta", codigo: "PACIENTE_DESISTE", detalle: "El paciente escribió que no desea continuar. Confirmar y cerrar la solicitud con el motivo «El paciente desistió»." };
const ALERTA_EPS: Accion = { tipo: "alerta", codigo: "EPS_FUERA_DE_ALCANCE", detalle: "El paciente dice que su EPS no es Salud Total ni SOS. El bot le indicó que el equipo revisará si se puede atender." };
// EPS que este canal no atiende (solo Salud Total y SOS). Devuelve el nombre como lo escribió el paciente.
const EPS_OTRAS: [RegExp, string][] = [
  [/\bsanitas\b/, "Sanitas"], [/\bsura\b/, "Sura"], [/\bnueva eps\b/, "Nueva EPS"], [/\bcoomeva\b/, "Coomeva"],
  [/\bcompensar\b/, "Compensar"], [/\bfamisanar\b/, "Famisanar"], [/\bemssanar\b/, "Emssanar"], [/\basmet\b/, "Asmet Salud"],
  [/\bcomfenalco\b/, "Comfenalco"], [/\bcoosalud\b/, "Coosalud"], [/\bmutual ser\b/, "Mutual Ser"], [/\baliansalud\b/, "Aliansalud"],
  [/\bsavia salud\b/, "Savia Salud"], [/\bmedimas\b/, "Medimás"],
];
function epsNoAtendida(t: string): string | null {
  if (/\b(salud total|sos|servicio occidental)\b/.test(t)) return null;
  // «Antes tenía Sanitas, me pasé»: no es la EPS actual.
  if (/\b(antes|anterior|me pase|me cambie|me cambiaron|ya no tengo|cambie de)\b/.test(t)) return null;
  for (const [re, nombre] of EPS_OTRAS) {
    const m = re.exec(t);
    // «La clínica Sura», «IPS Sanitas»: es el lugar donde lo atendieron, no su EPS.
    if (m && !/\b(clinica|ips|hospital|centro|sede|laboratorio|consultorio|drogueria|farmacia)( \w+)?\s*$/.test(t.slice(0, m.index))) {
      return nombre;
    }
  }
  return null;
}
// Mensaje que solo agradece o confirma («gracias», «ok», un emoji): no pide respuesta.
function esCortesia(t: string): boolean {
  const letras = t.replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  return !letras || /^(muchas |mil )?gracias( por (la|su) (atencion|ayuda|informacion))?( (doctor|doctora|senor|senora))?$|^(ok|okey|vale|listo|perfecto|bueno|dale|bendiciones|igualmente|de nada|amen|entendido|super)( gracias)?$/.test(letras);
}
const ALERTA_CAMBIO_CITA: Accion = { tipo: "alerta", codigo: "CAMBIO_CITA", detalle: "El paciente quiere cancelar o cambiar una cita ya asignada. Contactarlo por WhatsApp." };
const ALERTA_PERSONA: Accion = { tipo: "alerta", codigo: "SOLICITA_PERSONA", detalle: "El paciente pidió hablar con una persona. Contactarlo por WhatsApp." };

export const esSi =(t: string) => SI.test(normalizar(t));
export const esNo = (t: string) => NO.test(normalizar(t));

function pregunta(paso: Paso, datos: Datos): string {
  switch (paso) {
    case "INICIO":
      return M.bienvenida;
    case "CONSENTIMIENTO":
      return M.consentimiento;
    case "DOCUMENTO":
      return M.documento;
    case "CONFIRMAR_DOCUMENTO":
      return M.confirmarDocumento(datos.documentoPorConfirmar ?? "");
    case "NOMBRE":
      return M.nombre;
    case "EPS":
      return M.eps;
    case "EPS_OTRA":
      return M.epsOtraPregunta;
    case "SERVICIO":
    case "ESPECIALISTA":
      return M.servicio;
    case "EDAD":
      return M.edad;
    case "ORDEN":
      return M.orden;
    case "HISTORIA":
      return M.historia;
    case "OPS":
      return M.ops;
    case "TERAPIA_PREVIA":
    case "ULTIMA_ASISTENCIA":
      return M.ultimaAsistencia;
    case "PLAN":
      return M.plan;
    case "PREFERENCIA":
      return M.preferencia;
    case "FACTORES":
      return M.factores;
    case "RECOLECTANDO":
      return M.saludo;
    case "FINAL":
      return M.yaRegistrada;
  }
}

const PASOS_SIN_DOCUMENTOS: Paso[] = ["DOCUMENTO", "CONFIRMAR_DOCUMENTO", "NOMBRE", "EPS", "EPS_OTRA", "EDAD", "SERVICIO", "ESPECIALISTA"];

/** Número de opción escrito por el paciente ("2", "2.", "opción 2"), o null. */
function numeroOpcion(t: string): number | null {
  const m = /^(?:opcion |la )?(\d{1,2})$/.exec(t.trim());
  return m ? Number(m[1]) : null;
}

function resumen(s: SolicitudContexto & { ultima_asistencia?: string | null }, datos: Datos, servicio: ServicioCita | null): string {
  const lineas = [
    "Esto es lo que registramos:",
    `• Paciente: ${s?.nombre ?? "—"}`,
    `• Documento: ${s?.documento ?? "—"}`,
    `• EPS: ${s?.eps_texto ?? "—"}`,
    `• Servicio: ${s?.servicio_texto ?? "—"}`,
  ];
  if (servicio && claseServicio(servicio) === "TERAPIA") {
    if (s?.ultima_asistencia) lineas.push(`• Última terapia: ${s.ultima_asistencia.split("-").reverse().join("/")}`);
  } else if (!servicio || requiereHistoria(servicio)) {
    lineas.push(`• Historia clínica: ${datos.paginas ? `${datos.paginas} página(s)` : "pendiente"}`);
  }
  return lineas.join("\n");
}

// ------------------------------------------------------------------ motor

export function procesar(estado: Estado, entrada: Entrada, ctx: Contexto): Resultado {
  const respuestas: string[] = [];
  const acciones: Accion[] = [];
  let paso = estado.paso;
  let datos: Datos = { ...estado.datos };
  const hayConsentimiento = !["INICIO", "CONSENTIMIENTO"].includes(paso);
  // Vista de la solicitud con los cambios de este mismo mensaje (la base aún no los tiene).
  const sol: NonNullable<SolicitudContexto> = { ...(ctx.solicitud ?? {}) };
  const act = (campos: CamposSolicitud) => {
    acciones.push({ tipo: "actualizar", campos });
    Object.assign(sol, campos);
  };
  const catalogo = ctx.catalogo ?? null;
  const menuServicios = () => (catalogo ? serviciosPara(catalogo, sol.eps) : { principales: [], especialistas: [] });
  const servicioElegido = (): ServicioCita | null =>
    catalogo?.servicios.find((s) => s.id === sol.servicio_cita_id) ?? null;

  // Pregunta del paso. Las de menú guardan en `datos` qué opciones se mostraron.
  const preguntar = (p: Paso): string => {
    if (p === "SERVICIO") {
      const { principales, especialistas } = menuServicios();
      if (!principales.length && !especialistas.length) {
        delete datos.opciones;
        return M.servicio;
      }
      datos.opciones = [...principales.map((s) => s.id), ...(especialistas.length ? [OPCION_ESPECIALISTAS] : [])];
      return M.servicioMenu([...principales.map((s) => s.nombre), ...(especialistas.length ? [M.opcionEspecialistas] : [])]);
    }
    if (p === "ESPECIALISTA") {
      const { especialistas } = menuServicios();
      datos.opciones = especialistas.map((s) => s.id);
      return M.especialistaMenu(especialistas.map((s) => s.nombre));
    }
    if (p === "PREFERENCIA") {
      const s = servicioElegido();
      const opciones = s && catalogo ? opcionesPaciente(franjasPara(catalogo, s, sol.edad), s.duracion_min) : [];
      if (!s || !opciones.length) {
        delete datos.franjas;
        return M.preferencia;
      }
      datos.franjas = opciones;
      return M.preferenciaOpciones(s.nombre, s.duracion_min, opciones);
    }
    return pregunta(p, datos);
  };

  // --- Flujo por tipo de solicitud (docs/superpowers/specs/2026-11-24-flujo-conversacion-bot.md) ---
  // Terapia: última asistencia → plan. Valoración/especialista: orden → (historia) → (OPS).
  // Sin catálogo (servicio en texto libre) se conserva el flujo anterior: orden → historia.
  const clase = () => {
    const s = servicioElegido();
    return s ? claseServicio(s) : null;
  };
  const inicioDocumentos = (): Paso => (clase() === "TERAPIA" ? "ULTIMA_ASISTENCIA" : "ORDEN");
  const despuesDeEdad = (): Paso => (sol.servicio_texto ? inicioDocumentos() : "SERVICIO");
  const despuesDeServicio = (): Paso => (sol.edad == null ? "EDAD" : inicioDocumentos());
  const despuesDeOrden = (): Paso => {
    const s = servicioElegido();
    if (!s || requiereHistoria(s)) return "HISTORIA";
    return despuesDeHistoria();
  };
  const despuesDeHistoria = (): Paso => {
    const s = servicioElegido();
    if (s && requiereOps(s, sol.eps, sol.edad)) {
      act({ autorizacion_estado: "NO_RECIBIDA" });
      return "OPS";
    }
    return "PREFERENCIA";
  };
  const despuesDeUltimaAsistencia = (): Paso => (datos.planRecibido ? "PREFERENCIA" : "PLAN");

  const elegirServicio = (s: ServicioCita): Resultado => {
    if (s.edad_minima != null && sol.edad != null && sol.edad < s.edad_minima) {
      acciones.push({
        tipo: "alerta",
        codigo: "MENOR_EDAD_ESPECIALISTA",
        detalle: `El paciente tiene ${sol.edad} años y pidió ${s.nombre}, que no atiende a menores de ${s.edad_minima} años. El bot le indicó acudir a su EPS para que lo redirijan.`,
      });
      ir("SERVICIO", M.menorEspecialista(s.edad_minima));
      return fin();
    }
    act({ servicio_cita_id: s.id, servicio_texto: s.nombre });
    delete datos.opciones;
    ir(despuesDeServicio());
    return fin();
  };

  const ir = (nuevo: Paso, extra?: string) => {
    paso = nuevo;
    if (extra) respuestas.push(extra);
    respuestas.push(preguntar(nuevo));
  };
  const fin = (): Resultado => ({ estado: { paso, datos }, respuestas, acciones });

  // --- Primer mensaje ------------------------------------------------------------------
  // Flujo corto (2026-11-24): un solo saludo pide todo; lo que el paciente envíe después se recoge en silencio.
  if (paso === "INICIO") {
    // «Gracias», «ok» o un emoji sueltos (p. ej. después de cancelar) no abren una conversación nueva.
    if (entrada.tipo === "texto" && esCortesia(normalizar(entrada.texto))) return { estado: ESTADO_INICIAL, respuestas: [], acciones: [] };
    datos = { inicio: ctx.ahora };
    respuestas.push(M.saludo);
    const pendiente: NonNullable<Datos["pendiente"]> = {};
    if (entrada.tipo === "texto") {
      const t = normalizar(entrada.texto);
      if (PIDE_PERSONA.test(t)) {
        respuestas.push(M.persona);
        datos.avisoPersona = ctx.ahora;
        pendiente.pidioPersona = true;
      }
      // Paciente con cita ya asignada que escribe para cancelarla o cambiarla: la alerta sale cuando continúa.
      const epsOtra = epsNoAtendida(t);
      if (epsOtra) {
        respuestas.push(M.epsFueraDeAlcance);
        datos.avisoEps = ctx.ahora;
        pendiente.epsOtra = epsOtra;
      }
      if (CAMBIO_CITA.test(t) || CANCELAR.test(t)) {
        respuestas.push(M.cambioCita);
        datos.avisoCambioCita = ctx.ahora;
        pendiente.cambioCita = true;
      }
      const docs = extraerDocumentos(entrada.texto);
      const nombre = extraerNombre(entrada.texto);
      if (docs.length === 1) pendiente.documento = docs[0];
      if (docs.length > 1) respuestas.push(M.documentoAmbiguo);
      if (nombre) pendiente.nombre = nombre;
    } else if (entrada.tipo === "media") {
      pendiente.medios = [entrada.mediaId];
    }
    if (Object.keys(pendiente).length) datos.pendiente = pendiente;
    paso = "RECOLECTANDO";
    return fin();
  }
  // Flujo corto: el bot no escribe por iniciativa propia. Si el paciente deja de escribir media hora,
  // la conversación queda terminada; si vuelve a escribir (o pregunta por su proceso pasada la media
  // hora del saludo), se le responde una sola vez con lo que falta.
  // Cada mensaje enviado cuenta para el límite mensual: el mismo aviso no se repite en media hora.
  const avisar = (
    clave: "avisoFormato" | "avisoPersona" | "avisoSinDocumento" | "avisoDocumentoExtra" | "avisoCambioCita" | "otroPaciente" | "avisoEps",
    texto: string,
  ): boolean => {
    if (minutosDesde(datos[clave], ctx.ahora) < MINUTOS_ESPERA) return false;
    datos[clave] = ctx.ahora;
    respuestas.push(texto);
    return true;
  };
  const silencio = minutosDesde(datos.ultimaEntrada ?? datos.inicio, ctx.ahora);
  const tocaResponder = (texto: string | null) =>
    minutosDesde(datos.recordado, ctx.ahora) >= MINUTOS_ESPERA &&
    (silencio >= MINUTOS_ESPERA ||
      (texto !== null && esPreguntaDeEstado(texto) && minutosDesde(datos.inicio, ctx.ahora) >= MINUTOS_ESPERA));

  // Desiste con la solicitud ya creada: se avisa al equipo (que la cierra) y la conversación vuelve al
  // principio; si escribe de nuevo recibe el saludo y empieza otra solicitud.
  // Habla de cancelar o cambiar una cita ya asignada: se avisa al equipo, la solicitud sigue igual.
  const cambioCita = (): Resultado => {
    if (avisar("avisoCambioCita", M.cambioCita)) acciones.push(ALERTA_CAMBIO_CITA);
    return fin();
  };
  const desistir = (): Resultado => {
    acciones.push(ALERTA_DESISTE, { tipo: "nuevaSolicitud" });
    respuestas.push(M.cancelada);
    return { estado: ESTADO_INICIAL, respuestas, acciones };
  };

  if (paso === "FINAL" && datos.completa) {
    const texto = entrada.tipo === "texto" ? entrada.texto : null;
    const t = texto ? normalizar(texto) : "";
    const responder = tocaResponder(texto);
    datos.ultimaEntrada = ctx.ahora;
    if (entrada.tipo === "media") {
      acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "DESCONOCIDO" });
      // Queda en la solicitud. Si llega después de media hora sin escribir (no son páginas que se seguían
      // subiendo), puede ser una orden nueva: se avisa al equipo y al paciente.
      if (silencio >= MINUTOS_ESPERA && avisar("avisoDocumentoExtra", M.documentoExtra)) {
        acciones.push({ tipo: "alerta", codigo: "DOCUMENTO_DESPUES_DE_COMPLETA", detalle: "El paciente envió otro documento con la solicitud ya completa. Revisar si es para otra cita (otra orden)." });
      }
      return fin();
    }
    if (PIDE_PERSONA.test(t)) {
      acciones.push(ALERTA_PERSONA);
      avisar("avisoPersona", M.persona);
      return fin();
    }
    if (CAMBIO_CITA.test(t)) return cambioCita();
    if (CANCELAR.test(t)) return desistir();
    // Con la solicitud completa dice que su EPS no es Salud Total ni SOS: se registra y se avisa.
    const epsOtra = epsNoAtendida(t);
    if (epsOtra && sol.eps !== "OTRA") {
      act({ eps: "OTRA", eps_texto: epsOtra });
      acciones.push(ALERTA_EPS);
      avisar("avisoEps", M.epsFueraDeAlcance);
      return fin();
    }
    if (ES_NUEVA.test(t)) {
      acciones.push({ tipo: "nuevaSolicitud" });
      datos = { inicio: ctx.ahora, canal: datos.canal };
      // «Nueva solicitud para mi hijo Mateo… TI …»: los datos se guardan al continuar, como en el primer mensaje.
      const docs = extraerDocumentos(texto!);
      const nombre = extraerNombre(texto!);
      const pendiente: NonNullable<Datos["pendiente"]> = {};
      if (docs.length === 1) pendiente.documento = docs[0];
      if (nombre) pendiente.nombre = nombre;
      if (Object.keys(pendiente).length) datos.pendiente = pendiente;
      paso = "RECOLECTANDO";
      respuestas.push(M.saludo);
      return fin();
    }
    // Corrige la cédula o el nombre con la solicitud ya completa: se actualiza y se avisa al equipo.
    if (esCorreccion(t) || PARA_PACIENTE.test(t)) {
      const docs = extraerDocumentos(texto!).filter((d) => d !== sol.documento);
      const leido = extraerNombre(texto!);
      const campos: CamposSolicitud = {};
      if (docs.length === 1) campos.documento = docs[0];
      if (leido && leido !== sol.nombre) campos.nombre = leido;
      if (docs.length > 1) respuestas.push(M.documentoAmbiguo);
      else if (Object.keys(campos).length) {
        act(campos);
        respuestas.push(M.datoCorregido);
        acciones.push({ tipo: "alerta", codigo: "DATO_CORREGIDO", detalle: "El paciente corrigió la cédula o el nombre con la solicitud ya completa. Verificar los datos." });
      }
      if (respuestas.length) return fin();
    }
    if (responder && !esCortesia(t)) {
      datos.recordado = ctx.ahora;
      respuestas.push(M.solicitudCompleta);
    }
    return fin();
  }

  if (paso === "RECOLECTANDO") {
    const texto = entrada.tipo === "texto" ? entrada.texto : null;
    // «Aquí va la orden»: el documento viene en camino, no se le recuerda lo que falta.
    const responder = tocaResponder(texto) && !(texto !== null && ANUNCIA_ENVIO.test(normalizar(texto)));
    datos.ultimaEntrada = ctx.ahora;
    // Continuar la conversación después del saludo es la aceptación (texto PRELIMINAR).
    const yaCreada = datos.solicitudCreada === true;
    // Un «no» (o «cancelar») antes de que exista la solicitud no es aceptación: no se guarda nada.
    const t0 = entrada.tipo === "texto" ? normalizar(entrada.texto) : "";
    if (!datos.solicitudCreada && (RECHAZO.test(t0) || CANCELAR.test(t0))) {
      respuestas.push(CANCELAR.test(t0) ? M.cancelada : M.consentimientoRechazado);
      return { estado: ESTADO_INICIAL, respuestas, acciones: [] };
    }
    // «Ok, gracias» después del saludo (p. ej. tras preguntar si atienden su EPS) no es aceptación:
    // no se crea una solicitud vacía. Se crea cuando envíe datos o documentos.
    if (!datos.solicitudCreada && entrada.tipo === "texto" && esCortesia(t0)) return fin();
    if (!datos.solicitudCreada && entrada.tipo !== "otro") {
      acciones.push({ tipo: "crearSolicitud" });
      datos.solicitudCreada = true;
      // Lo que llegó en el primer mensaje se registra ahora que el paciente aceptó.
      const p = datos.pendiente;
      delete datos.pendiente;
      if (p?.documento || p?.nombre) act({ ...(p.documento ? { documento: p.documento } : {}), ...(p.nombre ? { nombre: p.nombre } : {}) });
      for (const mediaId of p?.medios ?? []) acciones.push({ tipo: "encolar", mediaId, tipoDocumento: "DESCONOCIDO" });
      if (p?.pidioPersona) acciones.push(ALERTA_PERSONA);
      if (p?.cambioCita) acciones.push(ALERTA_CAMBIO_CITA);
      if (p?.epsOtra) {
        act({ eps: "OTRA", eps_texto: p.epsOtra });
        acciones.push(ALERTA_EPS);
      }
    }
    if (entrada.tipo === "media") {
      acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "DESCONOCIDO" });
      return fin(); // en silencio: el bot responde cuando todo llegó o después de la espera
    }
    if (entrada.tipo === "texto") {
      const t = normalizar(entrada.texto);
      if (PIDE_PERSONA.test(t)) {
        acciones.push(ALERTA_PERSONA);
        avisar("avisoPersona", M.persona);
      }
      // Cancelar o cambiar una cita ya asignada: se avisa al equipo y se guardan los datos del mismo mensaje.
      if (CAMBIO_CITA.test(t)) cambioCita();
      // EPS que no se atiende por este canal: se registra, se avisa una vez y el equipo decide.
      const epsOtra = epsNoAtendida(t);
      if (epsOtra && sol.eps !== "OTRA") {
        act({ eps: "OTRA", eps_texto: epsOtra });
        acciones.push(ALERTA_EPS);
        avisar("avisoEps", M.epsFueraDeAlcance);
      }
      if (CANCELAR.test(t)) return desistir();
      // «NUEVA» a mitad de una solicitud: se explica en vez de ignorarlo (la actual sigue abierta).
      if (yaCreada && ES_NUEVA.test(t)) {
        respuestas.push(M.nuevaEnCurso);
        return fin();
      }
      // «No tengo la orden»: se le dice qué hacer, una vez cada media hora.
      if (NO_TENGO.test(t)) {
        const guia = /\borden\b/.test(t) ? M.faltaOrden : /\bhistoria\b/.test(t) ? M.faltaHistoria : /\bplan\b/.test(t) ? M.sinPlan : null;
        if (guia) avisar("avisoSinDocumento", guia);
      }
      // Un dato ya guardado solo se reemplaza si el paciente dice que lo corrige («perdón, la cédula es…»).
      // Pide para otra persona más con datos ya dados: no se mezclan; se registra aparte con NUEVA.
      if ((sol.documento || sol.nombre) && OTRO_PACIENTE.test(t)) {
        avisar("otroPaciente", M.otroPaciente);
        return fin();
      }
      // «La cita es para mi hijo…» también reemplaza lo que ya estaba (la mamá dio primero su cédula).
      const corrige = esCorreccion(t) || PARA_PACIENTE.test(t);
      let docs = sol.documento && !corrige ? [] : extraerDocumentos(entrada.texto);
      // «No es 1000000070 sino 1000000071»: el número que ya estaba es el que se corrige.
      if (corrige && sol.documento) docs = docs.filter((d) => d !== sol.documento);
      if (docs.length > 1) respuestas.push(M.documentoAmbiguo);
      const doc = docs.length === 1 ? docs[0] : null;
      let leido = sol.nombre && !corrige ? null : extraerNombre(entrada.texto);
      // Nombre partido en dos mensajes («Juan» y luego «Prueba Gómez»): se unen.
      // El nombre de pila se conserva aunque en medio llegue otro mensaje (la cédula, una foto).
      const parcial = datos.nombreParcial;
      if (!sol.nombre && parcial && leido && leido.split(" ").length <= 2 && clave1(leido) !== clave1(parcial)) {
        leido = extraerNombre(`${parcial} ${leido}`) ?? leido;
      }
      if (leido) delete datos.nombreParcial;
      const pila = !sol.nombre && !leido ? extraerNombreDePila(entrada.texto) : null;
      if (pila) datos.nombreParcial = pila;
      const nombre = leido && leido !== sol.nombre ? leido : null;
      if (corrige && ((doc && sol.documento) || (nombre && sol.nombre))) respuestas.push(M.datoCorregido);
      if (doc || nombre) act({ ...(doc ? { documento: doc } : {}), ...(nombre ? { nombre } : {}) });
    } else {
      avisar("avisoFormato", entrada.tipo === "audio" ? M.audio : M.noSoportado);
      return fin();
    }
    const estado = estadoRecoleccion(sol, ctx.documentos ?? [], ctx.campos ?? []);
    if (estado.tipo === "COMPLETA") {
      paso = "FINAL";
      datos.completa = true;
      datos.recordado = ctx.ahora; // un «gracias» enseguida no recibe otra respuesta
      respuestas.push(hayIlegibles(ctx.documentos ?? []) ? M.recibidoTodoConIlegible : M.recibidoTodo);
      return fin();
    }
    // Tope de recordatorios por solicitud: cada uno gasta del cupo mensual y repetir la misma lista no ayuda.
    if (responder && (datos.recordatorios ?? 0) < MAX_RECORDATORIOS) {
      datos.recordado = ctx.ahora;
      datos.recordatorios = (datos.recordatorios ?? 0) + 1;
      respuestas.push(
        estado.tipo === "LEYENDO"
          ? M.leyendo
          : estado.tipo === "EN_REVISION"
            ? estado.faltanDatos.length ? M.enRevisionConDatos(enumerar(estado.faltanDatos)) : M.enRevision
            : M.faltan(enumerar(estado.faltan)),
      );
    }
    return fin();
  }

  // --- Mensajes que valen en cualquier paso ----------------------------------------------
  if (entrada.tipo === "audio") {
    respuestas.push(M.audio, preguntar(paso));
    return fin();
  }
  if (entrada.tipo === "otro") {
    respuestas.push(M.noSoportado, preguntar(paso));
    return fin();
  }
  if (entrada.tipo === "texto") {
    const t = normalizar(entrada.texto);
    if (/\b(asesor|asesora|persona|humano|agente|hablar con alguien|operador)\b/.test(t)) {
      if (hayConsentimiento)
        acciones.push({
          tipo: "alerta",
          codigo: "SOLICITA_PERSONA",
          detalle: "El paciente pidió hablar con una persona. Contactarlo por WhatsApp.",
        });
      respuestas.push(M.persona, preguntar(paso));
      return fin();
    }
    if (hayConsentimiento && paso !== "FINAL" && /^(cancelar|ya no|no quiero continuar|desisto)$/.test(t)) {
      acciones.push({
        tipo: "alerta",
        codigo: "PACIENTE_DESISTE",
        detalle: "El paciente escribió que no desea continuar. Confirmar y cerrar la solicitud con el motivo «El paciente desistió».",
      });
      paso = "FINAL";
      respuestas.push(M.cancelada);
      return fin();
    }
  }

  // --- Documentos según el paso --------------------------------------------------------
  if (entrada.tipo === "media") {
    switch (paso) {
      case "CONSENTIMIENTO":
        respuestas.push(M.consentimientoAntesDeDocumentos);
        return fin();
      case "ORDEN":
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "ORDEN" });
        ir(despuesDeOrden(), M.ordenRecibida);
        return fin();
      case "OPS":
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "AUTORIZACION" });
        ir("PREFERENCIA", M.opsRecibida);
        return fin();
      case "ULTIMA_ASISTENCIA":
      case "TERAPIA_PREVIA":
        // Mandó el plan antes de la fecha: se guarda y se sigue esperando la fecha.
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "PLAN" });
        datos.planRecibido = true;
        respuestas.push(M.planRecibido, preguntar("ULTIMA_ASISTENCIA"));
        paso = "ULTIMA_ASISTENCIA";
        return fin();
      case "HISTORIA":
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "HISTORIA" });
        datos.paginas = (datos.paginas ?? 0) + 1;
        respuestas.push(M.paginaRecibida(datos.paginas));
        return fin();
      case "PLAN":
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "PLAN" });
        ir("PREFERENCIA", M.planRecibido);
        return fin();
      default:
        if (PASOS_SIN_DOCUMENTOS.includes(paso)) {
          respuestas.push(M.documentosDespues, preguntar(paso));
          return fin();
        }
        // Después de la historia: se agrega a la solicitud; el worker identifica el tipo.
        acciones.push({ tipo: "encolar", mediaId: entrada.mediaId, tipoDocumento: "DESCONOCIDO" });
        respuestas.push(M.documentoAgregado);
        if (paso !== "FINAL") respuestas.push(preguntar(paso));
        return fin();
    }
  }

  // --- Texto según el paso -------------------------------------------------------------
  const texto = entrada.texto.trim();
  const t = normalizar(texto);

  switch (paso) {
    case "CONSENTIMIENTO":
      if (esSi(texto)) {
        acciones.push({ tipo: "crearSolicitud" });
        ir("DOCUMENTO", M.consentimientoAceptado);
      } else if (esNo(texto)) {
        paso = "INICIO"; // la conversación se descarta: no se guarda nada
        datos = {};
        respuestas.push(M.consentimientoRechazado);
      } else {
        respuestas.push(M.consentimiento);
      }
      return fin();

    case "DOCUMENTO": {
      const limpio = texto.replace(/[\s.,\-]/g, "");
      if (!/^[0-9A-Za-z]{4,20}$/.test(limpio) || !/\d{4}/.test(limpio)) {
        respuestas.push(M.documentoInvalido);
        return fin();
      }
      // No se corrige en silencio: si tenía separadores o letras, se pide confirmación.
      if (limpio !== texto || /[A-Za-z]/.test(limpio)) {
        datos.documentoPorConfirmar = limpio.toUpperCase();
        ir("CONFIRMAR_DOCUMENTO");
        return fin();
      }
      act({ documento: limpio });
      ir("NOMBRE");
      return fin();
    }

    case "CONFIRMAR_DOCUMENTO":
      if (esSi(texto) && datos.documentoPorConfirmar) {
        act({ documento: datos.documentoPorConfirmar });
        delete datos.documentoPorConfirmar;
        ir("NOMBRE");
      } else if (esNo(texto)) {
        delete datos.documentoPorConfirmar;
        ir("DOCUMENTO");
      } else {
        respuestas.push(preguntar(paso));
      }
      return fin();

    case "NOMBRE": {
      const nombre = texto.replace(/\s+/g, " ");
      const palabras = nombre.split(" ").filter((p) => p.length >= 2);
      if (!/^[\p{L}' .-]{5,120}$/u.test(nombre) || palabras.length < 2) {
        respuestas.push(M.nombreInvalido);
        return fin();
      }
      act({ nombre });
      ir("EPS");
      return fin();
    }

    case "EPS":
      if (t === "1" || /salud ?total/.test(t)) {
        act({ eps: "SALUD_TOTAL", eps_texto: t === "1" ? "Salud Total" : texto });
        ir("EDAD");
      } else if (t === "2" || /\bs ?o ?s\b|occidental/.test(t)) {
        act({ eps: "SOS", eps_texto: t === "2" ? "SOS" : texto });
        ir("EDAD");
      } else if (t === "3" || t === "otra") {
        ir("EPS_OTRA");
      } else if (/^[\p{L} .&-]{3,60}$/u.test(texto)) {
        return epsOtra(texto);
      } else {
        respuestas.push(M.eps);
      }
      return fin();

    case "EPS_OTRA":
      if (!/^[\p{L}\d .&-]{2,60}$/u.test(texto)) {
        respuestas.push(M.epsOtraPregunta);
        return fin();
      }
      return epsOtra(texto);

    case "SERVICIO": {
      if (datos.opciones?.length) {
        const n = numeroOpcion(t);
        const id = n != null && n >= 1 ? datos.opciones[n - 1] : undefined;
        if (id === OPCION_ESPECIALISTAS) {
          ir("ESPECIALISTA");
          return fin();
        }
        const s = id != null ? catalogo?.servicios.find((x) => x.id === id) : undefined;
        if (!s) {
          respuestas.push(M.opcionInvalida, preguntar("SERVICIO"));
          return fin();
        }
        return elegirServicio(s);
      }
      // Sin catálogo configurado: texto libre, como antes.
      if (texto.length < 3 || texto.length > 120 || texto.includes("\n")) {
        respuestas.push(M.servicioInvalido);
        return fin();
      }
      act({ servicio_texto: texto });
      ir(despuesDeServicio());
      return fin();
    }

    case "ESPECIALISTA": {
      const n = numeroOpcion(t);
      if (n === 0 || /^(volver|atras|regresar)$/.test(t)) {
        ir("SERVICIO");
        return fin();
      }
      const id = n != null && n >= 1 ? datos.opciones?.[n - 1] : undefined;
      const s = id != null ? catalogo?.servicios.find((x) => x.id === id) : undefined;
      if (!s) {
        respuestas.push(M.opcionInvalida, preguntar("ESPECIALISTA"));
        return fin();
      }
      return elegirServicio(s);
    }

    case "EDAD": {
      const m = t.match(/^(\d{1,3})( anos?)?$/);
      const edad = m ? Number(m[1]) : NaN;
      if (!(edad >= 0 && edad <= 120)) {
        respuestas.push(M.edadInvalida);
        return fin();
      }
      act({ edad });
      ir(despuesDeEdad());
      return fin();
    }

    case "ORDEN":
      if (NO_TENGO.test(t)) {
        // Sin orden no hay valoración ni especialista: la solicitud queda pendiente y se cierra la conversación.
        acciones.push({
          tipo: "alerta",
          codigo: "SIN_ORDEN",
          detalle: "El paciente no tiene la orden médica. El bot le indicó pedirla a su EPS y enviarla por este chat.",
        });
        paso = "FINAL";
        respuestas.push(M.faltaOrden);
      } else respuestas.push(M.orden);
      return fin();

    case "HISTORIA":
      if (t === "listo" || t === "ya" || t === "termine" || t === "eso es todo") {
        if (!datos.paginas) {
          respuestas.push(M.historiaSinPaginas);
          return fin();
        }
        if (sol.historia_estado === "POSIBLEMENTE_INCOMPLETA") respuestas.push(M.historiaIncompleta);
        ir(despuesDeHistoria());
      } else if (NO_TENGO.test(t)) {
        ir(despuesDeHistoria(), M.faltaHistoria);
      } else {
        respuestas.push(datos.paginas ? M.paginaRecibida(datos.paginas) : M.historia);
      }
      return fin();

    case "OPS":
      if (NO_TENGO.test(t)) ir("PREFERENCIA", M.faltaOps);
      else respuestas.push(M.ops);
      return fin();

    case "TERAPIA_PREVIA":
    case "ULTIMA_ASISTENCIA": {
      if (paso === "TERAPIA_PREVIA" && clase() !== "TERAPIA") {
        // Conversación del flujo anterior que no es continuidad: sigue con lo que falta.
        ir("PREFERENCIA");
        return fin();
      }
      if (NO_SE.test(t)) {
        acciones.push({
          tipo: "alerta",
          codigo: "CONTINUIDAD_SIN_FECHA",
          detalle: "El paciente no recuerda la fecha de su última terapia. Verificarla antes de agendar la continuidad.",
        });
        ir(despuesDeUltimaAsistencia());
        return fin();
      }
      const fecha = interpretarUltimaAsistencia(texto, ctx.ahora);
      if (!fecha) {
        respuestas.push(M.ultimaAsistenciaInvalida);
        paso = "ULTIMA_ASISTENCIA";
        return fin();
      }
      act({ ultima_asistencia: fecha });
      const dias = diasDesde(fecha, ctx.ahora);
      if (dias > DIAS_MAX_INASISTENCIA) {
        acciones.push({
          tipo: "alerta",
          codigo: "CONTINUIDAD_VENCIDA",
          detalle: `Última asistencia hace ${dias} días (máximo ${DIAS_MAX_INASISTENCIA}). El bot le indicó ir a medicina general de su EPS para renovar órdenes y documentos.`,
        });
        paso = "FINAL";
        respuestas.push(M.continuidadVencida(dias));
        return fin();
      }
      if (!datos.planRecibido) act({ plan_estado: "REQUERIDO_PENDIENTE" });
      ir(despuesDeUltimaAsistencia());
      return fin();
    }

    case "PLAN":
      if (NO_TENGO.test(t)) ir("PREFERENCIA", M.faltaPlan);
      else respuestas.push(M.plan);
      return fin();

    case "PREFERENCIA":
      if (datos.franjas?.length) {
        const n = numeroOpcion(t);
        const cualquiera = n === datos.franjas.length + 1 || /^(cualquiera|cualquier horario|indiferente|no|ninguna)$/.test(t);
        if (!cualquiera && !(n != null && n >= 1 && n <= datos.franjas.length)) {
          respuestas.push(M.opcionInvalida, preguntar("PREFERENCIA"));
          return fin();
        }
        if (!cualquiera) act({ preferencia_horario: datos.franjas[n! - 1] });
        delete datos.franjas;
        ir("FACTORES");
        return fin();
      }
      if (!esNo(texto) && !/^(ninguna|no tengo|cualquiera|indiferente)$/.test(t)) {
        act({ preferencia_horario: texto.slice(0, 120) });
      }
      ir("FACTORES");
      return fin();

    case "FACTORES": {
      const factores: string[] = [];
      if (!/^(ninguna|ninguno|no|0|4)$/.test(t)) {
        const numeros = t.split(/[\s,y]+/).filter(Boolean);
        if (!numeros.length || numeros.some((n) => !["1", "2", "3"].includes(n))) {
          respuestas.push(M.factoresInvalidos);
          return fin();
        }
        const mapa: Record<string, string> = { "1": "FUERA_DE_CALI", "2": "MOVILIDAD_REDUCIDA", "3": "EMBARAZO" };
        for (const n of new Set(numeros)) factores.push(mapa[n]);
      }
      // Adulto mayor se deriva de la edad declarada (60 años o más, Ley 1251 de 2008).
      if ((sol.edad ?? 0) >= 60) factores.push("ADULTO_MAYOR");
      if (factores.length) act({ factores, factores_origen: "DECLARADO" });
      paso = "FINAL";
      respuestas.push(resumen(sol, datos, servicioElegido()), M.recibida);
      return fin();
    }

    case "FINAL":
      if (t === "nueva" || t === "nueva solicitud") {
        acciones.push({ tipo: "nuevaSolicitud" });
        datos = { inicio: ctx.ahora, canal: datos.canal };
        paso = "RECOLECTANDO";
        respuestas.push(M.saludo);
      } else {
        respuestas.push(M.yaRegistrada);
      }
      return fin();
  }

  return fin();

  function epsOtra(nombreEps: string): Resultado {
    // PROMOVER solo atiende Salud Total y SOS por este canal: no se hacen preguntas que no van a servir.
    act({ eps: "OTRA", eps_texto: nombreEps });
    acciones.push({
      tipo: "alerta",
      codigo: "EPS_FUERA_DE_ALCANCE",
      detalle: `El paciente declaró la EPS «${nombreEps}», distinta de Salud Total y SOS. El bot terminó la conversación; decidir manualmente si se contacta.`,
    });
    paso = "FINAL";
    respuestas.push(M.epsFueraDeAlcance);
    return fin();
  }
}
