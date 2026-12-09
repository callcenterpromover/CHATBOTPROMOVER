// Qué quiere el paciente (conversación guiada): intención, servicio, EPS, edad y horario preferido.
// Reglas, sin IA. Reciben el texto ya normalizado (sin tildes, en minúsculas). Funciones puras.

import { aMinutos, franjasPara, opcionesPaciente, type Catalogo, type ServicioCita } from "../horarios";
import { claseServicio } from "./flujo";

export type Intencion = "CAMBIO" | "HORARIOS" | "REQUISITOS" | "ESTADO" | "TERAPIA" | "CITA" | null;

const HORARIOS =
  /\bhorarios?\b|\ba que horas?\b|\b(que|cuales) dias\b|\bcuando atienden\b|\bdias de atencion\b|\b(atienden|abren|trabajan) (los |el |este |hoy|manana|en )?(sabados?|domingos?|festivos?|fines? de semana|hoy|manana|lunes|martes|miercoles|jueves|viernes)?\s*\??$/;
const REQUISITOS = /\brequisitos?\b|\bque (documentos|papeles)\b|\bque (necesito|debo|tengo que|hay que|se necesita|toca)\b|\bque (envio|mando|llevo|les mando)\b/;
const ESTADO =
  /\b(ya )?me (asignaron|llamaron|agendaron|van a llamar)\b|\bcuando me (llaman|contactan|asignan|responden|avisan)\b|\b(como|en que) va\b|\bque (falta|me falta|sigue|paso)\b|\by entonces\b|\bnunca responden\b|\bno (me )?responden\b|\bya (quedo|les llego|llego)\b|\b(estado|novedad|novedades)\b|\bfalta algo\b|\b(leiste|leyo|leyeron|recibiste|recibio|recibieron|ves|viste|vieron|llegaron)\b/;
const TERAPIA = /\b(continu\w+|seguir|reanudar|renovar)\b.{0,20}\bterapias?\b|\bya (estoy|vengo|voy) en (las )?terapias?\b|\bcontinuidad\b|\bmas (terapias|sesiones)\b|\bestoy en terapias?\b/;
const CITA = /\b(cita|citas|agendar|agenda|valoracion|consulta)\b|\b(pedir|solicitar|sacar|programar) (una |la |mi )?(cita|terapia|terapias|valoracion)\b|\b(necesito|quiero|quisiera) (una |las |unas )?(terapia|terapias|valoracion)\b/;
const CAMBIO_LIBRE = /\b(cambiar|mover|aplazar|modificar|reagendar)\b.{0,12}\bcitas?\b|\breprogram\w*\b/;

export function detectarIntencion(t: string): Intencion {
  if (CAMBIO_LIBRE.test(t)) return "CAMBIO";
  if (HORARIOS.test(t)) return "HORARIOS";
  if (REQUISITOS.test(t)) return "REQUISITOS";
  if (ESTADO.test(t)) return "ESTADO";
  if (TERAPIA.test(t)) return "TERAPIA";
  if (CITA.test(t)) return "CITA";
  return null;
}

// ------------------------------------------------------------------ servicio

export type Familia =
  | "FISIO" | "FONO" | "OCUPACIONAL" | "RESPIRATORIA" | "ORTOPEDIA" | "FISIATRIA" | "INTERDISCIPLINARIO" | "INFILTRACIONES";

/** Orden = orden del menú. `codigos`: prefijos en Agendas de la valoración y de la continuidad. */
export const FAMILIAS: { id: Familia; nombre: string; patron: RegExp; primera: RegExp; continuidad: RegExp | null }[] = [
  { id: "FISIO", nombre: "Fisioterapia o terapia física", patron: /fisioterap|terapias? fisicas?/, primera: /^VAL_FISIO/, continuidad: /^TF_/ },
  { id: "FONO", nombre: "Fonoaudiología", patron: /fonoaud|\bfono\b|terapias? de(l)? lenguaje/, primera: /^VAL_FONO/, continuidad: /^T_FONO/ },
  { id: "OCUPACIONAL", nombre: "Terapia ocupacional", patron: /ocupacional/, primera: /^VAL_OCUPACIONAL/, continuidad: /^T_OCUPACIONAL/ },
  { id: "RESPIRATORIA", nombre: "Terapia respiratoria", patron: /respiratori/, primera: /^VAL_RESPIRATORIA/, continuidad: /^T_RESPIRATORIA/ },
  { id: "ORTOPEDIA", nombre: "Ortopedia", patron: /ortoped|\bupi\b/, primera: /^ORTOPEDIA/, continuidad: null },
  { id: "FISIATRIA", nombre: "Fisiatría", patron: /fisiatr|medicina fisica/, primera: /^FISIATRIA/, continuidad: null },
  { id: "INTERDISCIPLINARIO", nombre: "Equipo interdisciplinario", patron: /interdiscip/, primera: /^INTERDISCIPLINARIO/, continuidad: null },
  { id: "INFILTRACIONES", nombre: "Infiltraciones", patron: /infiltra/, primera: /^INFILTRACIONES/, continuidad: null },
];

export const familiaDe = (id: Familia) => FAMILIAS.find((f) => f.id === id)!;

/** Servicio que nombra el texto; null si no nombra ninguno o nombra varios (no se adivina). */
export function detectarFamilia(t: string): Familia | null {
  const halladas = FAMILIAS.filter((f) => f.patron.test(t));
  return halladas.length === 1 ? halladas[0].id : null;
}

/** Familias que existen en Agendas (con la EPS ya conocida, solo las de esa EPS). */
export function familiasDisponibles(cat: Catalogo, eps: string | null | undefined): Familia[] {
  return FAMILIAS.filter((f) => cat.servicios.some((s) => s.activo && deFamilia(s, f) && sirveEps(s, eps))).map((f) => f.id);
}

const deFamilia = (s: ServicioCita, f: (typeof FAMILIAS)[number]) => f.primera.test(s.codigo) || !!f.continuidad?.test(s.codigo);
const sirveEps = (s: ServicioCita, eps: string | null | undefined) =>
  s.eps === "TODAS" || !(eps === "SALUD_TOTAL" || eps === "SOS") || s.eps === eps;

/** Servicios de Agendas de la familia para esa EPS; con `modo`, solo primera vez o solo continuidad. */
export function serviciosDe(cat: Catalogo, familia: Familia, eps: string | null | undefined, modo?: "CITA" | "TERAPIA"): ServicioCita[] {
  const f = familiaDe(familia);
  return cat.servicios
    .filter((s) => s.activo && deFamilia(s, f) && sirveEps(s, eps))
    .filter((s) => !modo || !f.continuidad || (modo === "TERAPIA" ? claseServicio(s) === "TERAPIA" : claseServicio(s) !== "TERAPIA"))
    .sort((a, b) => a.orden - b.orden || a.id - b.id);
}

// ------------------------------------------------------------------ EPS y edad

export function detectarEps(t: string): "SALUD_TOTAL" | "SOS" | null {
  const antes = /\b(antes|anterior|me pase de|me cambie de|ya no tengo)\b/.test(t);
  const st = /\bsalud ?total\b/.test(t);
  // Comfandi atiende a SOS (criterio de PROMOVER).
  const sos = /\bsos\b|\bs o s\b|servicio occidental|\bcomfandi\b/.test(t);
  if (antes || st === sos) return null;
  return st ? "SALUD_TOTAL" : "SOS";
}

export function detectarEdad(t: string, soloNumero: boolean): number | null {
  // «hace 2 meses», «hace 3 años» es tiempo transcurrido, no una edad.
  if (/\bhace\b/.test(t)) return null;
  if (/\b(tiene|de) \d{1,2} (mes|meses)\b|\bmeses de edad\b/.test(t) || (soloNumero && /^\d{1,2} (mes|meses)$/.test(t))) return 0;
  const m = /\b(\d{1,3}) ?anos\b/.exec(t) ?? (soloNumero ? /^(?:tiene |son )?(\d{1,3})$/.exec(t) : null);
  const n = m ? Number(m[1]) : NaN;
  return n >= 0 && n <= 120 ? n : null;
}

// ------------------------------------------------------------------ fecha de nacimiento

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * Fecha de nacimiento en «15/03/1980», «15-3-80», «1980-03-15» o «15 de marzo de 1980» (ISO, o null).
 * Sin `sinRotulo`, solo si el texto dice «nació» o «nacimiento» (otra fecha suele ser la última terapia).
 */
export function detectarFechaNacimiento(texto: string, ahora: string, sinRotulo: boolean): string | null {
  const t = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!sinRotulo && !/\bnac(io|i|imiento|ida|ido)\b/.test(t)) return null;
  let d: number, m: number, a: number;
  let x: RegExpExecArray | null;
  if ((x = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t))) [a, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4}|\d{2})\b/.exec(t))) [d, m, a] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = new RegExp(`\\b(\\d{1,2}) de (${MESES.join("|")}) (?:de |del )?(\\d{4})\\b`).exec(t))) [d, m, a] = [Number(x[1]), MESES.indexOf(x[2]) + 1, Number(x[3])];
  else return null;
  const hoy = new Date(ahora);
  if (a < 100) a += a > hoy.getUTCFullYear() % 100 ? 1900 : 2000;
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d || a < 1900 || f > hoy) return null;
  return f.toISOString().slice(0, 10);
}

/** Años cumplidos a la fecha `ahora`. */
export function edadEn(fechaNacimiento: string, ahora: string): number {
  const [a, m, d] = fechaNacimiento.split("-").map(Number);
  const hoy = new Date(ahora);
  const cumplio = hoy.getUTCMonth() + 1 > m || (hoy.getUTCMonth() + 1 === m && hoy.getUTCDate() >= d);
  return hoy.getUTCFullYear() - a - (cumplio ? 0 : 1);
}

/** 1980-03-15 → 15/03/1980 */
export const fechaCorta = (iso: string) => iso.split("-").reverse().join("/");

// ------------------------------------------------------------------ horarios

/** «Lunes a viernes, de 7:00 a 8:30 a. m.» por cada rango; niños y adultos aparte si no se sabe la edad. */
export function horariosDe(cat: Catalogo, s: ServicioCita, edad: number | null | undefined): string[] {
  if (s.por_grupo_edad && edad == null) {
    const de = (e: number, rotulo: string) =>
      opcionesPaciente(franjasPara(cat, s, e), s.duracion_min).map((o) => `${rotulo}: ${o}`);
    const ninos = de(0, "Niños");
    const adultos = de(120, "Adultos");
    const sin = (l: string[]) => l.map((x) => x.slice(x.indexOf(": ") + 2));
    return sin(ninos).join() === sin(adultos).join() ? sin(ninos) : [...ninos, ...adultos];
  }
  return opcionesPaciente(franjasPara(cat, s, edad), s.duracion_min);
}

const DIA: [RegExp, number, string][] = [
  [/\blunes\b/, 1, "Lunes"], [/\bmartes\b/, 2, "Martes"], [/\bmiercoles\b/, 3, "Miércoles"],
  [/\bjueves\b/, 4, "Jueves"], [/\bviernes\b/, 5, "Viernes"], [/\bsabados?\b/, 6, "Sábado"], [/\bdomingos?\b/, 7, "Domingo"],
];
const MEDIODIA = 12 * 60;

/** Preferencia escrita con palabras («el jueves», «en la tarde», «cualquiera»).
 *  `disponible: false` = el servicio no se atiende ese día o jornada. */
export function detectarPreferencia(
  t: string,
  cat: Catalogo,
  s: ServicioCita,
  edad: number | null | undefined,
): { texto: string; disponible: boolean } | null {
  if (/\b(cualquier\w*|indiferente|no importa|me da igual|el que sea|sin preferencia)\b/.test(t)) return { texto: "Cualquier horario", disponible: true };
  const dias = DIA.filter(([re]) => re.test(t));
  const manana = /\bmananas?\b/.test(t);
  const tarde = /\btardes?\b/.test(t) && !/\bbuenas tardes\b/.test(t);
  if (!dias.length && manana === tarde) return null;
  const sirve = (dia: number | null) =>
    franjasPara(cat, s, edad).some(
      (f) => (dia === null || f.dia_semana === dia) && (manana === tarde || (aMinutos(f.hora_inicio) < MEDIODIA) === manana),
    );
  const jornada = manana === tarde ? "" : manana ? " en la mañana" : " en la tarde";
  const validos = dias.filter(([, n]) => sirve(n));
  if (dias.length) {
    const elegidos = validos.length ? validos : dias;
    return { texto: `${elegidos.map(([, , d]) => d).join(" o ")}${jornada}`, disponible: validos.length > 0 };
  }
  return { texto: `Cualquier día${jornada}`, disponible: sirve(null) };
}
