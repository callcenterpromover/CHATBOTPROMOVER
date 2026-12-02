// Flujo corto (PROMOVER, 2026-11-24): un saludo pide todo de una vez, el paciente envía datos y
// documentos sin preguntas intermedias y el bot solo vuelve a escribir cuando todo llegó, o si
// después de media hora sigue faltando algo. Funciones puras.

export const MINUTOS_ESPERA = 30;

export type DocumentoRecibido = { tipo_documento: string; estado: string };
export type DatosRecoleccion = { documento?: string | null; nombre?: string | null };
/** Campo que el OCR leyó de un documento (tabla campos_extraidos). */
export type CampoLeido = { campo: string; confianza: string | null; valor_ocr?: string | null };

// Palabras que nunca forman parte de un nombre. Si una línea sin marcador («me llamo…») contiene
// alguna, no se toma como nombre: es mejor dejar el nombre sin leer que guardar uno falso.
const PALABRAS_VACIAS = new Set([
  "hola", "buenas", "buenos", "buen", "dia", "dias", "tarde", "tardes", "noche", "noches", "gracias", "muchas",
  "cita", "citas", "quiero", "quisiera", "necesito", "solicito", "solicitar", "agendar", "agenda", "pedir", "una", "un",
  "por", "favor", "porfa", "porfavor", "mi", "mis", "su", "sus", "nombre", "completo", "es", "cedula", "cc", "ti", "c",
  "documento", "documentos", "numero", "soy", "me", "te", "le", "lo", "les", "llamo", "el", "se", "y", "o", "con",
  "para", "en", "al", "a", "que", "cual", "cuanto", "cuando", "como", "donde", "ya", "mas", "pero", "tengo", "tiene",
  "paciente", "terapia", "terapias", "fisioterapia", "fisica", "ocupacional", "lenguaje", "valoracion", "control",
  "orden", "medica", "historia", "clinica", "plan", "tratamiento", "autorizacion", "eps", "foto", "fotos", "pdf",
  "adjunto", "adjunta", "adjuntos", "envio", "envie", "enviar", "envia", "mando", "aqui", "aca", "ahi", "esta", "estan",
  "este", "esto", "ok", "listo", "lista", "si", "no", "bien", "vale", "perfecto", "claro", "todo", "nada", "nueva",
  "cancelar", "urgente", "ayuda", "informacion", "demora", "mama", "papa", "hijo", "hija", "esposo", "esposa",
  "senor", "senora", "sr", "sra", "puedo", "puede", "pueden", "celular", "telefono", "cel", "tel", "whatsapp",
  // EPS y lugares: «Salud Total», «Nueva EPS», «Cali, Valle» no son nombres.
  "salud", "total", "sos", "sura", "sanitas", "coomeva", "compensar", "famisanar", "emssanar", "asmet", "comfenalco",
  "cali", "valle", "cauca", "barrio", "sede", "consulta", "cirugia", "rodilla", "hombro", "columna", "espalda",
  // Documentos, correcciones y saludos en inglés: «pasaporte», «perdón, me equivoqué», «My name is…».
  "pasaporte", "passport", "extranjeria", "tarjeta", "identidad", "registro", "civil", "rc", "ce", "pa", "id",
  "perdon", "disculpa", "disculpe", "equivoque", "corrijo", "correccion", "corregir", "ahora", "otra", "otro",
  "my", "name", "is", "i", "need", "appointment", "hello", "hi", "the", "for", "please", "thanks",
  // Respuestas cortas que no son un nombre de pila («Bueno», «Dale», «Entendido»).
  "bueno", "buena", "okey", "oki", "dale", "saludos", "bendiciones", "amen", "ola", "holi", "holis", "igualmente",
  "entendido", "entiendo", "exacto", "correcto", "cierto", "jaja", "jajaja", "mmm", "ah", "eh", "uy", "listos",
  "tambien", "ademas", "siempre", "sufre", "padece", "estuvo", "fue", "va", "iba",
  "necesita", "necesitamos", "necesitan", "requiere", "requiero", "requerimos", "quiere", "queremos", "solicita",
  // Servicios, días y quejas: nunca son un nombre.
  "ortopedia", "fisiatria", "fonoaudiologia", "equipo", "interdisciplinario", "infiltraciones", "infiltracion", "respiratoria",
  "lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo", "manana", "horario", "horarios", "nunca", "responden",
  "nadie", "primera", "vez", "cualquiera", "especialista", "especialistas", "modelo", "rehabilitacion",
  "presenta", "recibe", "debe", "lleva", "asiste", "esta", "estan", "ira",
]);
// Partículas que van dentro de un nombre («María de los Ángeles»), nunca al principio ni al final.
const CONECTORES = new Set(["de", "del", "la", "las", "los", "san"]);
// Palabras completas: «Diana» no empieza por el saludo «día».
const SALUDO_INICIAL = /^(?:(?:hola|buenas|buenos|buen|dias?|tardes?|noches?)(?!\p{L})[\s,.!¡]*)+/u;
// El paciente es un familiar de quien escribe: «mi hijo es Luis…», «mi mamá se llama Rosa…», «para mi papá Pedro…».
const MARCADOR_FAMILIAR =
  /(?:para )?(?:mi|su) (?:hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe)\s*(?:es|se llama|:)?[\s,:]+(.+)/u;
const MARCADOR_NOMBRE = /(?:me llamo|se llama|la cita de|es para|my name is|(?:esta|era) mal\W+(?:es|son)|para mi (?:hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe)|(?:mi|su) nombre(?: completo)? es|nombre(?: completo)?(?: del paciente)?\s*(?:es|[:=])|el paciente es|paciente\s*[:=]|soy)\s+(.+)/u;

const sinTildes = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");
const clave = (p: string) => sinTildes(p).toLowerCase();
const capitalizar = (p: string): string =>
  CONECTORES.has(clave(p))
    ? p.toLowerCase()
    : p.split("-").map((x) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()).join("-");
// Una palabra de nombre: letras, o apellidos compuestos con guion («Peña-Gómez»).
const PALABRA_NOMBRE = /^\p{L}+(?:-\p{L}+)*$/u;

// Antes de un número, estas palabras dicen que no es la cédula (celular, orden, autorización…).
const NO_ES_CEDULA = /(?:cel|celular|tel|telefono|whatsapp|contacto|orden|autorizacion|radicado|nit|historia|edad|registro(?!\W*civil)|pasaporte|passport|extranjeria)\W*(?:\w+\W+){0,2}$/;

/** Número de cédula escrito en el texto (6 a 11 dígitos, con o sin puntos o espacios).
 *  No toma celulares (10 dígitos que empiezan por 3) ni números que el texto presenta como otra cosa. */
export function extraerDocumento(texto: string): string | null {
  return extraerDocumentos(texto)[0] ?? null;
}

/** Todos los números de documento distintos del texto (p. ej. la cédula del acudiente y la TI del hijo). */
export function extraerDocumentos(texto: string): string[] {
  const encontrados: string[] = [];
  const agregar = (d: string) => {
    if (!encontrados.includes(d)) encontrados.push(d);
  };
  // Pasaporte o cédula de extranjería: letras y números después de la palabra («pasaporte AB1234567»).
  for (const m of texto.matchAll(/\b(?:pasaporte|passport|pa|c\.?\s?e\.?|extranjer[ií]a)\s*(?:n(?:o|°|º|úmero|umero)\.?\s*)?[:#]?\s*([A-Za-z0-9]{5,15})\b/giu)) {
    if (/\d/.test(m[1])) agregar(m[1].toUpperCase());
  }
  // Números: con o sin separadores de miles (puntos, espacios o guiones). Un número pegado a letras
  // («AB1234567») no es una cédula; un punto al final de la frase no impide leerla.
  const re = /(?<![\p{L}\d]|\d[.\s-])(\d{1,4}(?:[.\s-]\d{3}){1,3}|\d{4,11})(?!\d|[.\s-]\d|\p{L})/gu;
  for (const m of texto.matchAll(re)) {
    const digitos = m[1].replace(/\D/g, "");
    if (digitos.length < 4 || digitos.length > 11) continue;
    if (digitos.length === 10 && digitos.startsWith("3")) continue; // celular colombiano
    const antes = clave(texto.slice(0, m.index).split(/[\n,;\d]/).at(-1) ?? ""); // desde el número o la coma anterior
    if (NO_ES_CEDULA.test(antes)) continue;
    // Cédulas antiguas de 4 o 5 dígitos: solo si el texto dice que es la cédula («cc 94512»).
    if (digitos.length < 6 && !MARCA_CEDULA.test(antes)) continue;
    agregar(digitos);
  }
  return encontrados;
}

const MARCA_CEDULA = /(?:\bc\W?c|cedula|documento|identificacion|registro\W*civil|\br\W?c|\bti|\bt\W?i)\W*(?:es\W*|numero\W*|no\W*)?$/;

/** Palabras (solo letras) de un trozo de texto, sin números ni la sigla «CC». */
function palabras(trozo: string): string[] | null {
  const ps = trozo.replace(/[\d.,;:!¡()"'*_/-]+/g, " ").split(/\s+/).filter(Boolean);
  return ps.every((p) => /^\p{L}+$/u.test(p)) ? ps : null;
}

/** 2 a 6 palabras de nombre; los conectores solo en medio. */
function comoNombre(ps: string[]): string | null {
  const reales = ps.filter((p) => !CONECTORES.has(clave(p)));
  if (reales.length < 2 || reales.length > 6 || reales.some((p) => p.length < 2)) return null;
  if (CONECTORES.has(clave(ps[0])) || CONECTORES.has(clave(ps.at(-1)!))) return null;
  return ps.map(capitalizar).join(" ");
}

/** Nombre completo escrito en el texto, por línea:
 *  - después de «me llamo», «mi nombre es», «nombre:», «soy»…: las palabras que siguen, hasta la primera que no es de nombre;
 *  - sin marcador: solo si la línea es únicamente un nombre (quitando saludo inicial y cédula).
 *  Ante la duda devuelve null: el equipo completa el nombre en el panel. */
export function extraerNombre(texto: string): string | null {
  // Emojis y símbolos fuera: «Laura Prueba Gómez 😊» es un nombre.
  const limpio = texto.normalize("NFC").replace(/[\p{Extended_Pictographic}\p{So}‍️]/gu, " ");
  const lineas = limpio.split(/[\n;]+/).map((l) => l.trim()).filter(Boolean);
  // «Soy Ana…, mi hijo es Luis…»: el nombre del familiar (el paciente) va primero.
  for (const linea of lineas) {
    const m = clave(linea).match(MARCADOR_FAMILIAR);
    if (!m) continue;
    const n = nombreTras(linea, m[1]);
    if (n) return n;
  }
  for (const linea of lineas) {
    // Se prueban todos los marcadores de la línea: en «La cita de fisioterapia es para Juan…» el
    // primero («la cita de») no trae nombre y el segundo («es para») sí.
    const c = clave(linea);
    let desde = 0;
    let hubo = false;
    for (let m = MARCADOR_NOMBRE.exec(c); m; m = MARCADOR_NOMBRE.exec(c.slice(desde))) {
      hubo = true;
      const n = nombreTras(linea, m[1]);
      if (n) return n;
      desde += m.index + 1;
    }
    // Si ningún marcador trajo un nombre, se prueba la línea sin marcador («Es para mi abuela, Rosa Prueba Vega»).
    if (hubo && !/[,:]/.test(linea)) continue;
    if (/[?¿]/.test(linea)) continue;
    // La línea completa o, si trae comas o dos puntos («Pedro Prueba, 1000000033, terapia física»;
    // «Ahora mi hijo: Mateo Prueba Ramos TI …»), cada trozo.
    for (const trozo of [linea, ...(/[,:]/.test(linea) ? linea.split(/[,:]/) : [])]) {
      const n = soloNombre(trozo.trim());
      if (n) return n;
    }
  }
  return null;
}

/** Las palabras de nombre que siguen a un marcador («me llamo …»), hasta la primera que no lo es.
 *  `resto` es lo que capturó el marcador sobre el texto sin tildes: se toma el original en la misma posición. */
function nombreTras(linea: string, resto: string): string | null {
  const ps: string[] = [];
  for (const p of linea.slice(linea.length - resto.length).split(/[\s,.!?¡¿]+/).filter(Boolean)) {
    if (/\d/.test(p) || /^c\.?c\.?$/i.test(p)) break;
    if (!PALABRA_NOMBRE.test(p) || PALABRAS_VACIAS.has(clave(p))) break;
    ps.push(p);
  }
  while (ps.length && CONECTORES.has(clave(ps.at(-1)!))) ps.pop();
  return comoNombre(ps);
}

/** ¿Es una sola palabra que puede ser un nombre de pila («Juan»)? */
/** Nombre de pila suelto: «Juan», «Hola soy Laura», «Mi nombre es María». Sirve para unirlo a los
 *  apellidos que el paciente escriba después. */
export function extraerNombreDePila(texto: string): string | null {
  const t = texto.normalize("NFC").trim();
  if (esPalabraDeNombre(t)) return capitalizar(t);
  const m = clave(t).match(MARCADOR_NOMBRE);
  if (!m) return null;
  const ps = t.slice(t.length - m[1].length).split(/[\s,.!?¡¿]+/).filter(Boolean);
  return ps.length === 1 && esPalabraDeNombre(ps[0]) ? capitalizar(ps[0]) : null;
}

/** ¿El texto presenta un nombre («me llamo…», «mi hijo es…», «nombre:»)? */
export function tieneMarcadorNombre(texto: string): boolean {
  const c = clave(texto.normalize("NFC"));
  return MARCADOR_FAMILIAR.test(c) || MARCADOR_NOMBRE.test(c);
}

export function esPalabraDeNombre(texto: string): boolean {
  return PALABRA_NOMBRE.test(texto) && texto.length >= 2 && !PALABRAS_VACIAS.has(clave(texto)) && !CONECTORES.has(clave(texto));
}

/** El trozo es únicamente un nombre (quitando saludo inicial, cédula y títulos como «Sr.»), o null. */
function soloNombre(trozo: string): string | null {
  const sinSaludo = trozo.slice(clave(trozo).match(SALUDO_INICIAL)?.[0].length ?? 0);
  const sinCedula = sinSaludo.replace(
    /(?<!\p{L})(?:c\.?\s?c|cedula|cédula|t\.?\s?i|r\.?\s?c|c\.?\s?e|tarjeta de identidad|registro civil|sr|sra|srta|señor|señora|senor|senora|don|doña|dona|dr|dra)(?!\p{L})\.?:?/giu,
    " ",
  );
  const ps = palabras(sinCedula);
  if (!ps || ps.some((p) => PALABRAS_VACIAS.has(clave(p)))) return null;
  return comoNombre(ps);
}

export type Estado =
  | { tipo: "COMPLETA" }
  | { tipo: "LEYENDO" } // hay documentos sin leer todavía
  | { tipo: "EN_REVISION"; faltanDatos: string[] } // hay documentos que el sistema no identificó: decide el equipo
  | { tipo: "FALTAN"; faltan: string[] };

/** ¿Llegó todo? Completa = documento + nombre + (plan de tratamiento) o (orden + historia).
 *  La cédula y el nombre cuentan si el paciente los escribió o si el OCR los leyó de un documento
 *  con confianza media o alta (el equipo verifica en el panel). Nunca dice que falta un documento
 *  si hay alguno que el sistema no pudo identificar. */
export function estadoRecoleccion(d: DatosRecoleccion, docs: DocumentoRecibido[], campos: CampoLeido[] = []): Estado {
  const leidoDe = (campo: string) =>
    campos.some((c) => c.campo === campo && c.confianza !== "BAJA" && (c.valor_ocr === undefined || !!c.valor_ocr?.trim()));
  const faltanDatos = [
    ...(d.documento || leidoDe("DOCUMENTO") ? [] : ["el número de cédula"]),
    ...(d.nombre || leidoDe("NOMBRE") ? [] : ["el nombre completo"]),
  ];
  const leidos = docs.filter((x) => x.estado === "COMPLETADO");
  const tipos = new Set(leidos.map((x) => x.tipo_documento));
  const docsOk = tipos.has("PLAN") || (tipos.has("ORDEN") && tipos.has("HISTORIA"));
  // Mientras quede un documento por leer no se declara completa: así el aviso final llega una sola vez
  // y después de cualquier pedido de reenvío, no antes.
  if (docs.some((x) => x.estado === "PENDIENTE" || x.estado === "EN_PROCESO")) return { tipo: "LEYENDO" };
  if (docsOk && !faltanDatos.length) return { tipo: "COMPLETA" };
  if (!docsOk && leidos.some((x) => x.tipo_documento === "DESCONOCIDO" || x.tipo_documento === "AUTORIZACION")) {
    return { tipo: "EN_REVISION", faltanDatos };
  }
  const faltanDocs = docsOk
    ? []
    : tipos.has("ORDEN")
      ? ["la historia clínica"]
      : tipos.has("HISTORIA")
        ? ["la orden médica"]
        : ["la orden médica", "la historia clínica (o, si ya estás en terapias, solo el plan de tratamiento)"];
  return { tipo: "FALTAN", faltan: [...faltanDatos, ...faltanDocs] };
}

/** ¿Alguno de los documentos no se pudo leer y se pidió reenviarlo? */
export function hayIlegibles(docs: DocumentoRecibido[]): boolean {
  return docs.some((x) => x.estado === "REENVIO_REQUERIDO");
}

/** ¿El paciente pregunta por su proceso? («¿qué falta?», «¿cómo va mi solicitud?», «¿ya me llamaron?»…). */
export function esPreguntaDeEstado(texto: string): boolean {
  const t = sinTildes(texto).toLowerCase();
  return /\?|\b(falta|faltan|estado|proceso|como va|que paso|novedad|respuesta|solicitud|ya me|cuando)\b/.test(t);
}

export function minutosDesde(inicioIso: string | undefined, ahoraIso: string): number {
  if (!inicioIso) return Infinity;
  return (new Date(ahoraIso).getTime() - new Date(inicioIso).getTime()) / 60_000;
}

/** «a, b y c». */
export function enumerar(lista: string[]): string {
  return lista.length <= 1 ? (lista[0] ?? "") : `${lista.slice(0, -1).join(", ")} y ${lista.at(-1)}`;
}
