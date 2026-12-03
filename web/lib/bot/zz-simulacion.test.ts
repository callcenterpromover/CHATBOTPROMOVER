// TEMPORAL: simulación de conversaciones con el motor real (datos ficticios). Se borra después.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { CATALOGO_PRUEBA } from "../horarios.prueba";
import { despuesDeDocumentos } from "./guiado";
import { ESTADO_INICIAL, procesar, type Accion, type Entrada, type Estado, type SolicitudContexto } from "./motor";
import { estadoRecoleccion, type CampoLeido, type DocumentoRecibido } from "./recoleccion";

const BASE = new Date("2026-12-03T14:00:00.000Z").getTime();
const hora = (min: number) => new Date(BASE + min * 60_000).toISOString();

type OCR = { tipo: string; estado?: "COMPLETADO" | "REENVIO_REQUERIDO"; error?: boolean; campos?: CampoLeido[] };
type Paso =
  | { min: number; texto: string }
  | { min: number; foto: string; ocr: OCR } // el OCR termina 1 minuto después
  | { min: number; audio: true }
  | { min: number; sticker: true };

function simular(nombre: string, pasos: Paso[]): string {
  let estado: Estado = ESTADO_INICIAL;
  let sol: NonNullable<SolicitudContexto> = {};
  const docs: (DocumentoRecibido & { media: string })[] = [];
  let campos: CampoLeido[] = [];
  const log: string[] = [`## ${nombre}`, ""];
  const alertas: string[] = [];

  const aplicar = (acc: Accion[]) => {
    for (const a of acc) {
      if (a.tipo === "actualizar") sol = { ...sol, ...a.campos };
      if (a.tipo === "nuevaSolicitud") { sol = {}; docs.length = 0; campos = []; }
      if (a.tipo === "encolar") docs.push({ media: a.mediaId, tipo_documento: "DESCONOCIDO", estado: "PENDIENTE" });
      if (a.tipo === "alerta") alertas.push(a.codigo);
    }
  };
  const bot = (min: number, textos: string[]) =>
    textos.forEach((t) => log.push(`**${min.toString().padStart(3)}′ 🤖 Bot:** ${t.replace(/\n/g, "  \n> ")}`, ""));

  // Eventos: mensajes del paciente y fin de cada OCR, en orden de tiempo.
  type Ev = { min: number; orden: number; f: () => void };
  const evs: Ev[] = [];
  pasos.forEach((p, i) => {
    let entrada: Entrada;
    let quien: string;
    if ("texto" in p) { entrada = { tipo: "texto", texto: p.texto }; quien = `«${p.texto}»`; }
    else if ("foto" in p) { entrada = { tipo: "media", mediaId: `m${i}` }; quien = `📎 ${p.foto}`; }
    else if ("audio" in p) { entrada = { tipo: "audio" }; quien = "🎤 (nota de voz)"; }
    else { entrada = { tipo: "otro" }; quien = "🙂 (sticker)"; }
    evs.push({
      min: p.min, orden: i * 2, f: () => {
        log.push(`**${p.min.toString().padStart(3)}′ 👤 Paciente:** ${quien}`, "");
        const r = procesar(estado, entrada, { ahora: hora(p.min), solicitud: sol, catalogo: CATALOGO_PRUEBA, documentos: docs, campos });
        estado = r.estado;
        aplicar(r.acciones);
        bot(p.min, r.respuestas);
      },
    });
    if ("foto" in p) {
      const id = `m${i}`;
      evs.push({
        min: p.min + 1, orden: i * 2 + 1, f: () => {
          const d = docs.find((x) => x.media === id);
          if (!d) return;
          d.tipo_documento = p.ocr.tipo;
          d.estado = p.ocr.estado ?? "COMPLETADO";
          campos = [...campos, ...(p.ocr.campos ?? [])];
          log.push(`*${(p.min + 1).toString().padStart(3)}′ ⚙️ OCR: «${p.foto}» → ${d.tipo_documento} / ${d.estado}${p.ocr.campos?.length ? ` (leyó: ${p.ocr.campos.map((c) => `${c.campo} ${c.confianza}`).join(", ")})` : ""}*`, "");
          const r = despuesDeDocumentos(estado, { ahora: hora(p.min + 1), solicitud: sol, catalogo: CATALOGO_PRUEBA, documentos: docs, campos });
          estado = r.estado;
          aplicar(r.acciones);
          bot(p.min + 1, r.respuestas);
        },
      });
    }
  });
  evs.sort((a, b) => a.min - b.min || a.orden - b.orden).forEach((e) => e.f());

  log.push(
    "**Resultado en el panel:**",
    `- Paso final: \`${estado.paso}\` · Cédula: ${sol.documento ?? "—"} · Nombre: ${sol.nombre ?? "—"}`,
    `- Documentos: ${docs.map((d) => `${d.tipo_documento} (${d.estado})`).join(", ") || "ninguno"} · Estado: ${estadoRecoleccion(sol, docs, campos).tipo}`,
    `- Alertas al equipo: ${alertas.join(", ") || "ninguna"}`,
    "",
  );
  return log.join("\n");
}

const ORDEN: OCR = { tipo: "ORDEN" };
const HISTORIA: OCR = { tipo: "HISTORIA" };

it.runIf(process.env.SIM_SALIDA)("simulación", () => {
  const casos = [
    simular("1. Caso ideal: todo en orden", [
      { min: 0, texto: "Hola buenas tardes, quiero pedir una cita" },
      { min: 2, texto: "Laura Prueba Gómez, cédula 1000000020" },
      { min: 3, foto: "foto de la orden", ocr: ORDEN },
      { min: 4, foto: "foto de la historia", ocr: HISTORIA },
      { min: 8, texto: "Muchas gracias" },
    ]),
    simular("2. Paciente que ya está en terapias (envía el plan)", [
      { min: 0, texto: "Buenos días" },
      { min: 1, texto: "Me llamo Carlos Andrés Ficticio Ruiz" },
      { min: 1, texto: "CC 1.000.000.021" },
      { min: 2, foto: "plan de tratamiento", ocr: { tipo: "PLAN" } },
    ]),
    simular("3. Todo en un solo mensaje, con celular y para un familiar", [
      { min: 0, texto: "Buenas tardes quisiera una cita para mi mamá, el paciente es María de los Ángeles Prueba Ruiz cc 31.456.789, mi celular 3001234567" },
      { min: 1, foto: "orden", ocr: ORDEN },
      { min: 1, foto: "historia pág. 1", ocr: HISTORIA },
      { min: 1, foto: "historia pág. 2", ocr: HISTORIA },
    ]),
    simular("4. Envía solo la orden y vuelve 45 minutos después", [
      { min: 0, texto: "hola" },
      { min: 1, foto: "orden", ocr: ORDEN },
      { min: 46, texto: "Hola? ya quedó mi cita?" },
      { min: 50, texto: "1000000022 Pedro Ficticio Lopez" },
      { min: 52, foto: "historia", ocr: HISTORIA },
    ]),
    simular("5. Pregunta por su proceso a los 10 minutos", [
      { min: 0, texto: "Buenas" },
      { min: 2, texto: "Ana Prueba Torres 1000000023" },
      { min: 10, texto: "¿Cuándo me llaman?" },
      { min: 35, texto: "¿Qué me falta?" },
    ]),
    simular("6. Foto ilegible y archivo dañado", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Jorge Prueba Mejía, cédula 1000000024" },
      { min: 2, foto: "orden borrosa", ocr: { tipo: "DESCONOCIDO", estado: "REENVIO_REQUERIDO" } },
      { min: 3, foto: "historia borrosa", ocr: { tipo: "DESCONOCIDO", estado: "REENVIO_REQUERIDO" } },
      { min: 6, foto: "orden nítida", ocr: ORDEN },
      { min: 7, foto: "historia nítida", ocr: HISTORIA },
    ]),
    simular("7. Audios y stickers", [
      { min: 0, texto: "Hola" },
      { min: 1, audio: true },
      { min: 2, audio: true },
      { min: 3, sticker: true },
      { min: 4, texto: "Sofía Prueba Castro 1000000025" },
    ]),
    simular("8. Urgencia", [
      { min: 0, texto: "Es urgente, mi papá se cayó y no puede caminar" },
      { min: 1, texto: "Por favor es una emergencia" },
    ]),
    simular("9. El paciente desiste", [
      { min: 0, texto: "Hola" },
      { min: 2, texto: "Cancelar" },
    ]),
    simular("10. Envía la autorización de la EPS en vez de la historia", [
      { min: 0, texto: "Buenas tardes" },
      { min: 1, texto: "Luis Prueba Ortiz cc 1000000026" },
      { min: 2, foto: "orden", ocr: ORDEN },
      { min: 3, foto: "autorización EPS", ocr: { tipo: "AUTORIZACION" } },
      { min: 40, texto: "Ya envié todo?" },
    ]),
    simular("11. Solo escribe la cédula; el nombre lo lee el OCR", [
      { min: 0, texto: "Hola, cédula 1000000027" },
      { min: 1, foto: "orden", ocr: { tipo: "ORDEN", campos: [{ campo: "NOMBRE", confianza: "MEDIA", valor_ocr: "VALENTINA PRUEBA" }] } },
      { min: 2, foto: "historia", ocr: HISTORIA },
    ]),
    simular("12. Nombre difícil de reconocer", [
      { min: 0, texto: "Hola soy la hija de don Ramiro, necesito cita" },
      { min: 1, texto: "se llama ramiro prueba" },
      { min: 2, texto: "su cédula es 16.000.028" },
      { min: 3, foto: "orden", ocr: ORDEN },
      { min: 3, foto: "historia", ocr: HISTORIA },
    ]),
    simular("13. Después de completa: gracias, y luego una solicitud NUEVA", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Diana Prueba Vélez 1000000029" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 5, texto: "Gracias!" },
      { min: 60, texto: "Hola, cómo va mi solicitud?" },
      { min: 62, texto: "NUEVA" },
    ]),
    simular("14. Solo da el celular (no es la cédula)", [
      { min: 0, texto: "Hola, mi número es 3151234567, me pueden llamar?" },
      { min: 1, texto: "quiero hablar con un asesor" },
    ]),
    simular("15. Responde «no» al aviso de datos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "No" },
      { min: 2, texto: "No acepto" },
    ]),
    simular("16. Cédula del acudiente y TI del hijo en el mismo mensaje", [
      { min: 0, texto: "Buenas" },
      { min: 1, texto: "Mi cédula es 1000000030 pero la cita es para mi hijo Tomás Prueba Díaz TI 1100000031" },
      { min: 2, foto: "orden", ocr: ORDEN },
      { min: 2, foto: "historia", ocr: HISTORIA },
    ]),
    simular("17. Todo en una línea con comas y el servicio", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Pedro Prueba Salas, 1000000033, terapia física" },
    ]),
    simular("18. Nombre en mayúsculas y cédula con espacios, en líneas separadas", [
      { min: 0, texto: "Buenos días" },
      { min: 1, texto: "JUAN CAMILO PRUEBA\n1 000 000 032" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
    ]),
    simular("19. Solo un nombre de pila", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi nombre es Juan" },
      { min: 2, texto: "1000000034" },
      { min: 3, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 40, texto: "Hola, qué falta?" },
    ]),
    simular("20. Número de orden y de autorización (no son la cédula)", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Orden número 987654321, autorización 55667788" },
      { min: 40, texto: "¿Qué me falta?" },
    ]),
    simular("21. Pregunta mientras el OCR sigue leyendo", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Marta Prueba León 1000000035" },
      { min: 45, foto: "orden (el OCR tarda)", ocr: ORDEN },
      { min: 45, texto: "¿Ya les llegó?" },
    ]),
    simular("22. Envía la historia y dice que no tiene orden", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Raúl Prueba Mora cc 1000000036" },
      { min: 2, foto: "historia", ocr: HISTORIA },
      { min: 3, texto: "No tengo la orden todavía" },
      { min: 40, texto: "Entonces qué hago?" },
    ]),
    simular("23. Urgencia y luego sigue normal", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Tengo un dolor urgente en la espalda" },
      { min: 2, texto: "Nelly Prueba Ríos 1000000037" },
      { min: 3, foto: "plan", ocr: { tipo: "PLAN" } },
    ]),
    simular("24. Cancela y después manda una foto y vuelve a escribir", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "ya no" },
      { min: 5, foto: "orden", ocr: ORDEN },
      { min: 6, texto: "Hola, perdón, sí quiero la cita" },
      { min: 60, texto: "hola" },
    ]),
    simular("25. Completa y luego escribe «cancelar»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Iván Prueba Cano 1000000038" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "cancelar" },
    ]),
    simular("26. Solo emojis y «gracias»", [
      { min: 0, texto: "👍" },
      { min: 1, texto: "gracias" },
      { min: 35, texto: "🙏" },
    ]),
    simular("27. Vuelve al día siguiente con los documentos", [
      { min: 0, texto: "Hola, necesito cita. Soy Rosa Prueba Vega, cédula 1000000039" },
      { min: 1, texto: "Mañana les mando la orden" },
      { min: 1440, foto: "orden", ocr: ORDEN },
      { min: 1441, foto: "historia", ocr: HISTORIA },
    ]),
    simular("28. Cédula y nombre solo dentro del documento (OCR con confianza alta)", [
      { min: 0, texto: "Hola" },
      { min: 1, foto: "plan", ocr: { tipo: "PLAN", campos: [{ campo: "DOCUMENTO", confianza: "ALTA", valor_ocr: "1000000040" }, { campo: "NOMBRE", confianza: "ALTA", valor_ocr: "OSCAR PRUEBA" }] } },
    ]),
    simular("29. OCR lee el nombre con confianza baja", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "1000000041" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN", campos: [{ campo: "NOMBRE", confianza: "BAJA", valor_ocr: "0SC4R PRU3BA" }] } },
      { min: 40, texto: "listo?" },
    ]),
    simular("30. Escribe NUEVA antes de terminar la primera solicitud", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Elsa Prueba Mar 1000000042" },
      { min: 2, texto: "NUEVA" },
    ]),
    simular("31. Corrige la cédula después de escribirla mal", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Paula Prueba Rey 1000000050" },
      { min: 2, texto: "Perdón, me equivoqué, la cédula es 1000000051" },
    ]),
    simular("32. Corrige el nombre", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Andres Prueba 1000000052" },
      { min: 2, texto: "Corrijo: el nombre completo es Andrés Felipe Prueba Soto" },
    ]),
    simular("33. Pasaporte con letras", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Me llamo John Prueba Smith, pasaporte AB1234567" },
      { min: 40, texto: "¿Qué me falta?" },
    ]),
    simular("34. Cédula antigua de pocos dígitos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Gilberto Prueba Paz, cc 94512" },
      { min: 40, texto: "listo?" },
    ]),
    simular("35. Cédula con guiones", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Lina Prueba Gil cc 1000-000-053" },
    ]),
    simular("36. Nombre con guion, ñ y en minúsculas", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "me llamo josé maría peña-gómez 1000000054" },
      { min: 2, texto: "Iñaki Muñoz Prueba" },
    ]),
    simular("37. La palabra «urgencias» sin ser urgencia", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Me dieron la orden en urgencias la semana pasada" },
    ]),
    simular("38. «Ya no» dentro de una frase más larga", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Raquel Prueba Luna 1000000055" },
      { min: 2, texto: "ya no me duele tanto pero necesito la terapia" },
    ]),
    simular("39. Dos pacientes en el mismo chat (madre e hijo), uno tras otro", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Gloria Prueba Ramos 1000000056" },
      { min: 2, foto: "plan de Gloria", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "NUEVA" },
      { min: 11, texto: "Ahora mi hijo: Mateo Prueba Ramos TI 1100000057" },
      { min: 12, foto: "plan de Mateo", ocr: { tipo: "PLAN" } },
    ]),
    simular("40. Mensaje muy largo con la historia escrita", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Paciente: Hernán Prueba Cruz\nCC 1000000058\nDiagnóstico: lumbalgia mecánica crónica, dolor irradiado a miembro inferior derecho desde hace 6 meses, tratado con analgésicos sin mejoría. Se ordena terapia física 20 sesiones. Médico: Dr. Ficticio. Registro 123456." },
    ]),
    simular("41. Sticker como primer mensaje", [
      { min: 0, sticker: true },
      { min: 1, sticker: true },
      { min: 2, texto: "Hola" },
    ]),
    simular("42. Escribe en inglés", [
      { min: 0, texto: "Hello, I need an appointment" },
      { min: 1, texto: "My name is Mary Prueba, ID 1000000059" },
    ]),
    simular("43. Muchas fotos seguidas (historia de 8 páginas) y una ilegible", [
      { min: 0, texto: "Hola, Felipe Prueba Arias 1000000060" },
      { min: 1, foto: "orden", ocr: ORDEN },
      { min: 1, foto: "historia 1", ocr: HISTORIA },
      { min: 1, foto: "historia 2", ocr: HISTORIA },
      { min: 1, foto: "historia 3 (borrosa)", ocr: { tipo: "DESCONOCIDO", estado: "REENVIO_REQUERIDO" } },
      { min: 1, foto: "historia 4", ocr: HISTORIA },
      { min: 1, foto: "historia 5", ocr: HISTORIA },
    ]),
    simular("44. Pregunta precio, dirección y horario", [
      { min: 0, texto: "Hola, cuánto cuesta la terapia?" },
      { min: 1, texto: "Dónde quedan?" },
      { min: 2, texto: "A qué hora atienden?" },
      { min: 40, texto: "Hola?" },
    ]),
    simular("45. Envía solo la autorización de la EPS", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Camila Prueba Díaz 1000000061" },
      { min: 2, foto: "autorización", ocr: { tipo: "AUTORIZACION" } },
      { min: 40, texto: "Hola, falta algo?" },
    ]),
    simular("46. Corrige con «no es … sino …»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Tatiana Prueba Leal 1000000070" },
      { min: 2, texto: "No es 1000000070 sino 1000000071" },
    ]),
    simular("47. Corrige con «la correcta es»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Hugo Prueba Bernal 1000000074" },
      { min: 2, texto: "La correcta es 1000000075" },
    ]),
    simular("48. Nombre partido en dos mensajes", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Juan" },
      { min: 1, texto: "Prueba Gómez" },
      { min: 2, texto: "1000000076" },
      { min: 40, texto: "listo?" },
    ]),
    simular("49. Primero solo el nombre de pila y luego completo", [
      { min: 0, texto: "Hola soy Laura" },
      { min: 1, texto: "Laura Prueba Gómez, cc 1000000077" },
    ]),
    simular("50. Cédula pegada a las siglas y con puntos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "C.C.1.000.000.072 Sr. Carlos Prueba Mesa" },
    ]),
    simular("51. Transcribe la orden en texto", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "La orden dice: Juan Prueba Ríos CC 1000000073, terapia física 10 sesiones" },
    ]),
    simular("52. Cédula corta con la edad en el mismo mensaje", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi papá tiene 85 años, su cédula es 6543 y se llama Aurelio Prueba Mina" },
    ]),
    simular("53. Formas de cancelar que no son exactas", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Lucía Prueba Mora 1000000078" },
      { min: 2, texto: "ya no quiero la cita, gracias" },
      { min: 3, texto: "Desisto de la cita" },
    ]),
    simular("54. Pide una persona con otras palabras", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "¿Puedo hablar con alguien?" },
      { min: 2, texto: "Necesito que me llame una operadora" },
    ]),
    simular("55. Manda una foto horas después de completar", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Pablo Prueba Gil 1000000079" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 300, foto: "otra orden", ocr: ORDEN },
      { min: 302, texto: "Les mandé otra orden" },
    ]),
    simular("56. Escribe «hola» cada 31 minutos (cuántos mensajes gasta)", [
      { min: 0, texto: "Hola" },
      { min: 31, texto: "hola" },
      { min: 62, texto: "hola" },
      { min: 93, texto: "hola" },
      { min: 124, texto: "hola" },
    ]),
    simular("57. Manda la misma orden dos veces", [
      { min: 0, texto: "Hola, Diego Prueba Paz 1000000080" },
      { min: 1, foto: "orden", ocr: ORDEN },
      { min: 2, foto: "orden (repetida)", ocr: ORDEN },
      { min: 40, texto: "Ya mandé todo" },
    ]),
    simular("58. Dice la EPS y el servicio, sin datos", [
      { min: 0, texto: "Hola, es para Salud Total" },
      { min: 1, texto: "Terapia física para la rodilla" },
      { min: 40, texto: "Hola?" },
    ]),
    simular("59. Urgencia después de completar", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Óscar Prueba Ruiz 1000000081" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 20, texto: "Es urgente, me duele mucho" },
    ]),
    simular("60. Mensaje con la fecha de nacimiento", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Nació el 15/03/1960, se llama Rubén Prueba Lasso" },
      { min: 2, texto: "Fecha 1960-03-15 cc 1000000082" },
    ]),
    simular("61. Nombre de pila, luego la cédula y luego los apellidos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Juan" },
      { min: 2, texto: "1000000090" },
      { min: 3, texto: "Prueba Gómez" },
    ]),
    simular("62. Una palabra suelta que no es un nombre", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Bueno" },
      { min: 2, texto: "Prueba Gómez 1000000095" },
    ]),
    simular("63. Con los datos ya dados, pide cita para otro familiar con «disculpe»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Pedro Prueba Mora 1000000091" },
      { min: 3, texto: "Disculpe, mi hija también necesita: Sara Prueba Mora TI 1100000092" },
    ]),
    simular("64. «Perdón la demora» al enviar un documento", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Iris Prueba Toro 1000000096" },
      { min: 50, texto: "Perdón la demora, aquí va la orden" },
      { min: 50, foto: "orden", ocr: ORDEN },
    ]),
    simular("65. «No quiero continuar» refiriéndose a otra cosa", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Ester Prueba Lara 1000000097" },
      { min: 2, texto: "No quiero continuar con la orden vieja, les mando la nueva" },
    ]),
    simular("66. Cancelar una cita y pedir otra", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Fabio Prueba Rosas 1000000098" },
      { min: 2, texto: "Necesito cancelar la cita del martes y pedir otra para la otra semana" },
    ]),
    simular("67. «No es urgente»", [
      { min: 0, texto: "Hola, no es urgente, pero necesito una cita" },
      { min: 1, texto: "Gema Prueba Sol 1000000099" },
    ]),
    simular("68. «Mi nombre es María» y luego los apellidos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi nombre es María" },
      { min: 2, texto: "Gómez Prueba" },
    ]),
    simular("69. Número demasiado largo y cédula con «No.»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Radicado 123456789012" },
      { min: 2, texto: "CC No. 1000000093, Nora Prueba Paz" },
    ]),
    simular("70. Dos fotos antes de escribir nada", [
      { min: 0, foto: "orden", ocr: ORDEN },
      { min: 0, foto: "historia", ocr: HISTORIA },
      { min: 1, texto: "Tomás Prueba Vela 1000000100" },
    ]),
    simular("71. Nota de voz como primer mensaje", [
      { min: 0, audio: true },
      { min: 1, audio: true },
    ]),
    simular("72. Pide una persona con la solicitud completa", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Vera Prueba Cruz 1000000101" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "Quiero hablar con un asesor" },
    ]),
    simular("73. Solo signos de interrogación después de 30 minutos", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Ana Prueba Mejía 1000000102" },
      { min: 40, texto: "?" },
    ]),
    simular("74. El paciente es menor y escribe el acudiente con su propia cédula primero", [
      { min: 0, texto: "Hola, soy la mamá, mi cédula es 1000000103" },
      { min: 1, texto: "La cita es para mi hijo Samuel Prueba Ortiz, TI 1100000104" },
    ]),
    simular("75. Escribe la cédula en palabras", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Cédula: un millón ciento veinte mil" },
      { min: 40, texto: "listo?" },
    ]),
    simular("76. «Además, la cita es para fisioterapia» con los datos ya dados", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Olga Prueba Niño 1000000110" },
      { min: 2, texto: "Además, la cita es para fisioterapia" },
      { min: 3, foto: "plan", ocr: { tipo: "PLAN" } },
    ]),
    simular("77. «¿También necesitan la historia?»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Iván Prueba Rojas 1000000111" },
      { min: 2, texto: "¿También necesitan la historia para la cita?" },
    ]),
    simular("78. Nombre de pila y, mucho después, el nombre de otra persona", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Juan" },
      { min: 2, texto: "1000000112" },
      { min: 5, texto: "Pedro Pérez" },
    ]),
    simular("79. «Mi nombre está mal, es …»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Luis Prueba 1000000113" },
      { min: 2, texto: "Mi nombre está mal, es Luis Alberto Prueba Mena" },
    ]),
    simular("80. «NUEVA» con los datos en el mismo mensaje", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Rita Prueba Soto 1000000114" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "Nueva solicitud por favor, para mi hijo Mateo Prueba Soto TI 1100000115" },
    ]),
    simular("81. «Cancelar» como primer mensaje", [
      { min: 0, texto: "Cancelar" },
    ]),
    simular("82. Paciente con cita asignada escribe por primera vez para cambiarla", [
      { min: 0, texto: "Buenas tardes, necesito cancelar mi cita del martes" },
      { min: 1, texto: "Soy Marta Prueba Gil, cc 1000000116" },
    ]),
    simular("83. Corrige la cédula después de completar", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Nubia Prueba Rey 1000000117" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "Perdón, la cédula correcta es 1000000118" },
    ]),
    simular("84. Celular con indicativo +57", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi celular es +57 300 123 4567 y la cédula 1000000119, Edna Prueba Vivas" },
    ]),
    simular("85. Anuncia que adjunta pero nunca llega", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Saúl Prueba Mesa 1000000120" },
      { min: 2, texto: "Ya les adjunto la orden" },
      { min: 40, texto: "Les mando la historia en un rato" },
      { min: 80, texto: "Hola" },
    ]),
    simular("86. Saludo de noche con el nombre en la misma línea", [
      { min: 0, texto: "Buenas noches" },
      { min: 1, texto: "Buenas noches, Martha Prueba Ochoa 1000000121" },
    ]),
    simular("87. Pregunta si ya tiene cita asignada", [
      { min: 0, texto: "Hola, ya me asignaron la cita?" },
      { min: 1, texto: "Germán Prueba Lozano 1000000122" },
    ]),
    simular("88. La cita es para la mamá y quien escribe da su nombre", [
      { min: 0, texto: "Hola, soy Carolina Prueba Mejía" },
      { min: 1, texto: "La cita es para mi mamá Rosa Prueba Mejía cc 1000000123" },
    ]),
    simular("89. Pide reprogramar sin tener cita", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Quiero reprogramar" },
    ]),
    simular("90. Mensajes muy cortos uno tras otro", [
      { min: 0, texto: "hola" },
      { min: 0, texto: "buenas" },
      { min: 0, texto: "cita" },
      { min: 0, texto: "terapia" },
      { min: 1, texto: "rodilla" },
      { min: 35, texto: "?" },
    ]),
    simular("91. Desiste y pide asesor en el mismo mensaje", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Ana Prueba Lugo 1000000130" },
      { min: 2, texto: "No quiero seguir, pásame con un asesor" },
    ]),
    simular("92. Quien escribe da su nombre y luego el del hijo sin «para mi»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Soy Ana Prueba Lugo, mi hijo es Luis Prueba Lugo, TI 1100000131" },
    ]),
    simular("93. Nombre con emoji", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Laura Prueba Gómez 😊 cc 1000000132" },
    ]),
    simular("94. Apellidos primero y cédula al inicio", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "1000000133, Prueba Gómez Laura" },
    ]),
    simular("95. Urgencia y datos en el mismo mensaje", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Es urgente, mi papá Pedro Prueba Ruiz cc 1000000134 no puede caminar" },
    ]),
    simular("96. Cambio de cita y datos en el mismo mensaje", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Quiero reprogramar la cita de Marta Prueba Gil, cc 1000000135" },
    ]),
    simular("97. Cancela y luego solo agradece", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Rosa Prueba Vela 1000000136" },
      { min: 2, texto: "Cancelar" },
      { min: 3, texto: "Gracias por la atención" },
    ]),
    simular("98. Rechaza el aviso de datos y luego acepta", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "No" },
      { min: 2, texto: "Perdón, sí acepto" },
      { min: 3, texto: "Iván Prueba Toro 1000000137" },
    ]),
    simular("99. Dice que su EPS es otra (fuera de alcance)", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi EPS es Sanitas, Nelly Prueba Paz 1000000138" },
      { min: 40, texto: "¿Me pueden atender?" },
    ]),
    simular("100. No escribe datos: todo lo lee el OCR del plan", [
      { min: 0, texto: "Hola" },
      { min: 1, foto: "plan", ocr: { tipo: "PLAN", campos: [{ campo: "DOCUMENTO", confianza: "ALTA", valor_ocr: "1000000139" }, { campo: "NOMBRE", confianza: "MEDIA", valor_ocr: "HUGO PRUEBA LEAL" }] } },
    ]),
    simular("101. Pregunta «?» enseguida después de «recibimos todo»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Olga Prueba Niño 1000000140" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 4, texto: "?" },
      { min: 5, texto: "¿Y cuándo me llaman?" },
    ]),
    simular("102. Dos horas después de completar escribe «gracias»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Raúl Prueba Mesa 1000000141" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 120, texto: "Gracias" },
    ]),
    simular("103. Escribe la cédula dos veces distinta sin decir que corrige", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "1000000142" },
      { min: 2, texto: "1000000143" },
      { min: 3, texto: "Sara Prueba Rey" },
    ]),
    simular("104. Manda la orden de otra persona (el OCR lee otra cédula)", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Tomás Prueba Vela 1000000144" },
      { min: 2, foto: "orden de otra persona", ocr: { tipo: "ORDEN", campos: [{ campo: "DOCUMENTO", confianza: "ALTA", valor_ocr: "1000000999" }] } },
      { min: 3, foto: "historia", ocr: HISTORIA },
    ]),
    simular("105. «Hola» con la solicitud cancelada hace días", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Ester Prueba Lara 1000000145" },
      { min: 2, texto: "Desisto" },
      { min: 4320, texto: "Hola, quiero retomar mi cita" },
    ]),
    simular("106. Primer mensaje «ok» y luego pide cita", [
      { min: 0, texto: "ok" },
      { min: 1, texto: "Hola, necesito una cita" },
    ]),
    simular("107. «Nueva EPS» escrito por el paciente", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Juan Prueba Mora 1000000150" },
      { min: 2, texto: "Nueva EPS" },
    ]),
    simular("108. «Nueva EPS» después de completar la solicitud", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Lina Prueba Gil 1000000151" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "Nueva EPS" },
    ]),
    simular("109. Se atendió en una IPS que se llama como una EPS", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Me atendieron en la clínica Sura, la orden es de allá" },
    ]),
    simular("110. Menciona su EPS anterior", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Raúl Prueba Toro 1000000152" },
      { min: 2, texto: "Antes tenía Sanitas pero me pasé" },
    ]),
    simular("111. «Mi papá Pedro Prueba necesita terapia»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi papá Pedro Prueba Lasso necesita terapia, cc 1000000153" },
    ]),
    simular("112. «La cita de fisioterapia es para Juan…»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "La cita de fisioterapia es para Juan Prueba Ríos cc 1000000154" },
    ]),
    simular("113. «Es para mi abuela, Rosa Prueba…»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Es para mi abuela, Rosa Prueba Vega, cc 1000000155" },
    ]),
    simular("114. Pide asesor y da datos en el primer mensaje", [
      { min: 0, texto: "Hola, necesito hablar con un asesor, soy Ana Prueba Lugo cc 1000000156" },
      { min: 1, foto: "plan", ocr: { tipo: "PLAN" } },
    ]),
    simular("115. Pregunta si atienden su EPS", [
      { min: 0, texto: "Hola, ¿atienden Coomeva?" },
      { min: 1, texto: "Ok, gracias" },
    ]),
    simular("116. NUEVA y luego cancela la nueva", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mario Prueba Paz 1000000157" },
      { min: 2, foto: "plan", ocr: { tipo: "PLAN" } },
      { min: 10, texto: "NUEVA" },
      { min: 11, texto: "Ya no, cancelar" },
    ]),
    simular("117. Nombre con «de» en medio", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "María de Jesús Prueba, 1000000158" },
    ]),
    simular("118. Cédula sin espacio tras «CC:»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "CC:1000000159 Nombre: Pilar Prueba Díaz" },
    ]),
    simular("119. «Mi hijo y yo necesitamos cita»", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Mi hijo y yo necesitamos cita, soy Sandra Prueba Gil 1000000160" },
    ]),
    simular("120. «Gracias» después de que el bot dijo lo que falta", [
      { min: 0, texto: "Hola" },
      { min: 1, texto: "Ana Prueba Toro 1000000161" },
      { min: 40, texto: "¿Qué me falta?" },
      { min: 41, texto: "Gracias" },
    ]),
  ];
  writeFileSync(process.env.SIM_SALIDA!,`# Simulación de conversaciones del bot\n\n${casos.join("\n---\n\n")}`);
});
