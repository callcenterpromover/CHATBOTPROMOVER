import { describe, expect, it } from "vitest";
import { M } from "./mensajes";
import type { Catalogo } from "../horarios";
import { CATALOGO_PRUEBA } from "../horarios.prueba";
import { ESTADO_INICIAL, procesar, type Accion, type Contexto, type Entrada, type Estado } from "./motor";

const AHORA = "2026-11-15T10:00:00.000Z";
const texto = (t: string): Entrada => ({ tipo: "texto", texto: t });
const media = (id: string): Entrada => ({ tipo: "media", mediaId: id });
const ctx = (solicitud: Contexto["solicitud"] = null): Contexto => ({ ahora: AHORA, solicitud });

/** Ejecuta una conversación completa y acumula acciones y respuestas. */
// El flujo paso a paso (consentimiento, documento, nombre…) sigue vivo para las conversaciones que ya iban
// por la mitad cuando llegó el flujo corto: estas pruebas arrancan en ese punto.
const EN_CONSENTIMIENTO: Estado = { paso: "CONSENTIMIENTO", datos: { inicio: AHORA } };

function conversar(entradas: Entrada[], solicitud: Contexto["solicitud"] = null, catalogo: Catalogo | null = null) {
  let estado: Estado = EN_CONSENTIMIENTO;
  const acciones: Accion[] = [];
  const respuestas: string[] = [];
  let sol = solicitud;
  for (const e of entradas) {
    const r = procesar(estado, e, { ...ctx(sol), catalogo });
    // Como en la base: lo guardado en un mensaje se ve en el siguiente.
    sol = { ...(sol ?? {}), ...campos(r.acciones) };
    estado = r.estado;
    acciones.push(...r.acciones);
    respuestas.push(...r.respuestas);
  }
  return { estado, acciones, respuestas };
}

const campos = (acciones: Accion[]) =>
  Object.assign({}, ...acciones.filter((a) => a.tipo === "actualizar").map((a) => (a as { campos: object }).campos));

describe("flujo completo", () => {
  it("recorre todos los pasos y registra la solicitud sin confirmar cita", () => {
    const { estado, acciones, respuestas } = conversar(
      [
        texto("Hola, quiero una cita"),
        texto("Sí"),
        texto("1000000020"),
        texto("Laura Prueba Veinte"),
        texto("1"),
        texto("44"),
        texto("Terapia física integral"),
        media("m-orden"),
        media("m-hist-1"),
        media("m-hist-2"),
        texto("LISTO"),
        texto("En las mañanas"),
        texto("2"),
      ],
    );
    expect(estado.paso).toBe("FINAL");
    expect(estado.datos.inicio).toBe(AHORA);
    expect(acciones[0]).toEqual({ tipo: "crearSolicitud" });
    expect(campos(acciones)).toEqual({
      documento: "1000000020",
      nombre: "Laura Prueba Veinte",
      eps: "SALUD_TOTAL",
      eps_texto: "Salud Total",
      servicio_texto: "Terapia física integral",
      edad: 44,
      preferencia_horario: "En las mañanas",
      factores: ["MOVILIDAD_REDUCIDA"],
      factores_origen: "DECLARADO",
    });
    const encolados = acciones.filter((a) => a.tipo === "encolar");
    expect(encolados).toEqual([
      { tipo: "encolar", mediaId: "m-orden", tipoDocumento: "ORDEN" },
      { tipo: "encolar", mediaId: "m-hist-1", tipoDocumento: "HISTORIA" },
      { tipo: "encolar", mediaId: "m-hist-2", tipoDocumento: "HISTORIA" },
    ]);
    expect(respuestas.at(-1)).toBe(M.recibida);
    expect(respuestas.join(" ")).not.toMatch(/cita (confirmada|agendada|asignada)|tu cita es/i);
  });
});

describe("autorización de datos", () => {
  it("el primer mensaje es un saludo único que pide todo y avisa el tratamiento de datos", () => {
    const r = procesar(ESTADO_INICIAL, texto("hola"), ctx());
    expect(r.respuestas).toEqual([M.saludo]);
    expect(M.saludo).toContain("PROMOVER Cali");
    expect(M.saludo).toContain("Ley 1581");
    expect(r.estado.paso).toBe("RECOLECTANDO");
    expect(r.acciones).toEqual([]);
  });

  it("si no autoriza, no se crea nada y la conversación se descarta", () => {
    const { estado, acciones } = conversar([texto("hola"), texto("No")]);
    expect(estado).toEqual({ paso: "INICIO", datos: {} });
    expect(acciones).toEqual([]);
  });

  it("no recibe documentos antes de la autorización", () => {
    const { acciones, respuestas } = conversar([texto("hola"), media("m1")]);
    expect(acciones).toEqual([]);
    expect(respuestas.at(-1)).toBe(M.consentimientoAntesDeDocumentos);
  });

  it("una respuesta ambigua repite la pregunta", () => {
    const { estado, respuestas } = conversar([texto("hola"), texto("tal vez")]);
    expect(estado.paso).toBe("CONSENTIMIENTO");
    expect(respuestas.at(-1)).toBe(M.consentimiento);
  });
});

describe("validación de datos", () => {
  const hastaDocumento = [texto("hola"), texto("si")];

  it("documento con puntos: pide confirmación, no corrige en silencio", () => {
    const { estado, acciones } = conversar([...hastaDocumento, texto("1.000.000.020")]);
    expect(estado.paso).toBe("CONFIRMAR_DOCUMENTO");
    expect(estado.datos.documentoPorConfirmar).toBe("1000000020");
    expect(campos(acciones).documento).toBeUndefined();
    const r = conversar([...hastaDocumento, texto("1.000.000.020"), texto("sí")]);
    expect(campos(r.acciones).documento).toBe("1000000020");
    expect(r.estado.paso).toBe("NOMBRE");
  });

  it("documento inválido se vuelve a pedir", () => {
    const { estado, respuestas } = conversar([...hastaDocumento, texto("mi cédula")]);
    expect(estado.paso).toBe("DOCUMENTO");
    expect(respuestas.at(-1)).toBe(M.documentoInvalido);
  });

  it("nombre de una sola palabra se rechaza", () => {
    const { estado } = conversar([...hastaDocumento, texto("1000000020"), texto("Laura")]);
    expect(estado.paso).toBe("NOMBRE");
  });

  it("EPS distinta: termina la conversación con alerta para revisión manual", () => {
    const { estado, acciones, respuestas } = conversar([
      ...hastaDocumento, texto("1000000020"), texto("Laura Prueba"), texto("3"), texto("Nueva EPS"),
    ]);
    expect(estado.paso).toBe("FINAL");
    expect(campos(acciones)).toMatchObject({ eps: "OTRA", eps_texto: "Nueva EPS" });
    expect(acciones.some((a) => a.tipo === "alerta" && a.codigo === "EPS_FUERA_DE_ALCANCE")).toBe(true);
    expect(respuestas).toContain(M.epsFueraDeAlcance);
  });

  it("reconoce SOS escrito", () => {
    const { acciones } = conversar([...hastaDocumento, texto("1000000020"), texto("Laura Prueba"), texto("S.O.S")]);
    expect(campos(acciones).eps).toBe("SOS");
  });

  it("edad inválida se vuelve a pedir", () => {
    const pasos = [...hastaDocumento, texto("1000000020"), texto("Laura Prueba"), texto("1"), texto("cuarenta")];
    expect(conversar(pasos).estado.paso).toBe("EDAD");
  });

  it("no acepta documentos mientras pide datos", () => {
    const { acciones, respuestas } = conversar([...hastaDocumento, media("m1")]);
    expect(acciones.filter((a) => a.tipo === "encolar")).toEqual([]);
    expect(respuestas).toContain(M.documentosDespues);
  });
});

describe("documentos", () => {
  const hastaOrden = [
    texto("hola"), texto("si"), texto("1000000020"), texto("Laura Prueba"), texto("1"), texto("8"), texto("Terapia ocupacional"),
  ];

  it("LISTO sin páginas no avanza", () => {
    const { estado, respuestas } = conversar([...hastaOrden, media("o"), texto("listo")]);
    expect(estado.paso).toBe("HISTORIA");
    expect(respuestas.at(-1)).toBe(M.historiaSinPaginas);
  });

  it("avisa si la historia ya se detectó incompleta", () => {
    const { respuestas } = conversar([...hastaOrden, media("o"), media("h1"), texto("listo")], {
      historia_estado: "POSIBLEMENTE_INCOMPLETA",
    });
    expect(respuestas).toContain(M.historiaIncompleta);
  });

  it("sin historia: lo indica y sigue, la solicitud queda pendiente", () => {
    const { estado, respuestas } = conversar([...hastaOrden, media("o"), texto("no la tengo")]);
    expect(estado.paso).toBe("PREFERENCIA");
    expect(respuestas).toContain(M.faltaHistoria);
  });

  it("sin orden: termina con alerta y le indica pedirla a su EPS", () => {
    const { estado, acciones, respuestas } = conversar([...hastaOrden, texto("no la tengo")]);
    expect(estado.paso).toBe("FINAL");
    expect(respuestas.at(-1)).toBe(M.faltaOrden);
    expect(acciones.some((a) => a.tipo === "alerta" && a.codigo === "SIN_ORDEN")).toBe(true);
  });

  it("documentos después del registro se agregan sin tipo", () => {
    const final: Estado = { paso: "FINAL", datos: {} };
    const r = procesar(final, media("extra"), ctx());
    expect(r.acciones).toEqual([{ tipo: "encolar", mediaId: "extra", tipoDocumento: "DESCONOCIDO" }]);
    expect(r.respuestas).toEqual([M.documentoAgregado]);
  });
});

describe("mensajes especiales", () => {
  const enDocumento: Estado = { paso: "DOCUMENTO", datos: {} };

  it("audio: pide escribir y repite la pregunta", () => {
    const r = procesar(enDocumento, { tipo: "audio" }, ctx());
    expect(r.respuestas).toEqual([M.audio, M.documento]);
    expect(r.estado.paso).toBe("DOCUMENTO");
  });

  it("pedir una persona crea alerta", () => {
    const r = procesar(enDocumento, texto("quiero hablar con un asesor"), ctx());
    expect(r.acciones).toEqual([expect.objectContaining({ codigo: "SOLICITA_PERSONA" })]);
  });

  it("cancelar deja alerta para que una persona cierre", () => {
    const r = procesar(enDocumento, texto("cancelar"), ctx());
    expect(r.estado.paso).toBe("FINAL");
    expect(r.acciones).toEqual([expect.objectContaining({ codigo: "PACIENTE_DESISTE" })]);
  });

  it("NUEVA después del registro abre otra solicitud con el saludo único", () => {
    const r = procesar({ paso: "FINAL", datos: { canal: "whatsapp" } }, texto("Nueva"), ctx());
    expect(r.acciones).toEqual([{ tipo: "nuevaSolicitud" }]);
    expect(r.estado).toEqual({ paso: "RECOLECTANDO", datos: { inicio: AHORA, canal: "whatsapp" } });
    expect(r.respuestas).toEqual([M.saludo]);
  });

  it("adulto mayor se agrega por la edad declarada", () => {
    const r = procesar({ paso: "FACTORES", datos: {} }, texto("ninguna"), ctx({ edad: 72 }));
    expect(r.acciones).toEqual([
      { tipo: "actualizar", campos: { factores: ["ADULTO_MAYOR"], factores_origen: "DECLARADO" } },
    ]);
  });

  it("factores inválidos se vuelven a pedir", () => {
    const r = procesar({ paso: "FACTORES", datos: {} }, texto("5"), ctx());
    expect(r.estado.paso).toBe("FACTORES");
    expect(r.respuestas).toEqual([M.factoresInvalidos]);
  });
});

describe("servicios y horarios del panel Agendas", () => {
  const hastaEps = [texto("hola"), texto("si"), texto("1000000020"), texto("Laura Prueba")];
  const conCatalogo = (entradas: Entrada[]) => conversar(entradas, null, CATALOGO_PRUEBA);

  it("Salud Total: menú numerado, franjas del servicio y preferencia elegida", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("1")]);
    expect(r.estado.paso).toBe("ORDEN");
    expect(campos(r.acciones)).toMatchObject({ servicio_cita_id: 1, servicio_texto: "Valoración de fisioterapia" });
    expect(r.respuestas.join("\n")).toContain("1. Valoración de fisioterapia\n2. Terapia física");
    expect(r.respuestas.join("\n")).not.toContain("Especialistas");

    const fin = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("1"), media("o"), media("h"), texto("listo")]);
    expect(fin.estado.paso).toBe("PREFERENCIA");
    expect(fin.respuestas.at(-1)).toContain("1. Lunes a viernes, de 7:00 a. m. a 12:00 p. m.");
    expect(fin.respuestas.at(-1)).toContain("3. Cualquier horario");
    const elegida = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("1"), media("o"), media("h"), texto("listo"), texto("2")]);
    expect(elegida.estado.paso).toBe("FACTORES");
    expect(campos(elegida.acciones).preferencia_horario).toBe("Lunes a viernes, de 1:15 a 4:45 p. m.");
  });

  it("opción fuera del menú se vuelve a pedir", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("99")]);
    expect(r.estado.paso).toBe("SERVICIO");
    expect(r.respuestas).toContain(M.opcionInvalida);
  });

  it("SOS: valoración OPS sin martes", () => {
    const r = conCatalogo([...hastaEps, texto("2"), texto("40"), texto("1"), media("o"), media("h"), texto("listo")]);
    expect(campos(r.acciones).servicio_texto).toBe("Valoración de fisioterapia (OPS de terapia física integral)");
    expect(r.estado.paso).toBe("PREFERENCIA"); // la valoración SOS no exige OPS
    expect(r.respuestas.at(-1)).not.toMatch(/martes/i);
  });

  it("SOS: especialistas en un submenú y se puede volver", () => {
    const menu = conCatalogo([...hastaEps, texto("2"), texto("40")]);
    const opciones = menu.respuestas.at(-1)!;
    const n = opciones.split("\n").find((l) => l.includes("Especialistas"))!.split(".")[0];
    const r = conCatalogo([...hastaEps, texto("2"), texto("40"), texto(n), texto("1")]);
    expect(r.estado.paso).toBe("ORDEN");
    expect(campos(r.acciones)).toMatchObject({ servicio_cita_id: 5, servicio_texto: "Fisiatría" });
    const volver = conCatalogo([...hastaEps, texto("2"), texto("40"), texto(n), texto("0")]);
    expect(volver.estado.paso).toBe("SERVICIO");
  });

  it("SOS: menor de 16 no recibe cita con especialista y se le indica ir a su EPS", () => {
    const menu = conCatalogo([...hastaEps, texto("2"), texto("15")]);
    const n = menu.respuestas.at(-1)!.split("\n").find((l) => l.includes("Especialistas"))!.split(".")[0];
    const r = conCatalogo([...hastaEps, texto("2"), texto("15"), texto(n), texto("2")]);
    expect(r.estado.paso).toBe("SERVICIO");
    expect(r.respuestas).toContain(M.menorEspecialista(16));
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "MENOR_EDAD_ESPECIALISTA")).toBe(true);
    expect(campos(r.acciones).servicio_cita_id).toBeUndefined();
  });

  it("fonoaudiología: niños y adultos ven franjas distintas", () => {
    const fono = (edad: string) =>
      conCatalogo([...hastaEps, texto("1"), texto(edad), texto("3"), media("o")]).respuestas.at(-1)!;
    expect(fono("8")).toContain("Lunes a viernes, de 7:00 a 8:30 a. m.");
    expect(fono("30")).toContain("Lunes y miércoles, de 1:15 a 1:30 p. m.");
    expect(fono("30")).not.toContain("7:00");
  });

  it("terapia respiratoria muestra los turnos de las 11", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("50"), texto("5"), texto("hace 3 dias"), media("p")]);
    expect(campos(r.acciones).servicio_texto).toBe("Terapia respiratoria");
    expect(r.respuestas.at(-1)).toContain("de 11:00 a 11:40 a. m.");
  });

  it("servicio sin franjas: la preferencia queda en texto libre", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("50"), texto("6"), media("o"), texto("los lunes")]);
    expect(campos(r.acciones).preferencia_horario).toBe("los lunes");
    expect(r.respuestas).toContain(M.preferencia);
  });

  it("SOS fonoaudiología: después de la orden pide la OPS", () => {
    const r = conCatalogo([...hastaEps, texto("2"), texto("30"), texto("2"), media("o")]);
    expect(campos(r.acciones)).toMatchObject({ servicio_texto: "Valoración de fonoaudiología", autorizacion_estado: "NO_RECIBIDA" });
    expect(r.estado.paso).toBe("OPS");
    const conOps = conCatalogo([...hastaEps, texto("2"), texto("30"), texto("2"), media("o"), media("ops")]);
    expect(conOps.acciones.at(-1)).toEqual({ tipo: "encolar", mediaId: "ops", tipoDocumento: "AUTORIZACION" });
    expect(conOps.estado.paso).toBe("PREFERENCIA");
    const sinOps = conCatalogo([...hastaEps, texto("2"), texto("30"), texto("2"), media("o"), texto("no la tengo")]);
    expect(sinOps.respuestas).toContain(M.faltaOps);
    expect(sinOps.estado.paso).toBe("PREFERENCIA");
  });

  it("Salud Total fonoaudiología: el direccionamiento es la orden, no pide OPS ni historia", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("30"), texto("3"), media("o")]);
    expect(r.estado.paso).toBe("PREFERENCIA");
  });

  it("SOS especialista: orden e historia; OPS solo si es menor de edad", () => {
    const n = (edad: string) =>
      conCatalogo([...hastaEps, texto("2"), texto(edad)]).respuestas.at(-1)!.split("\n").find((l) => l.includes("Especialistas"))!.split(".")[0];
    const adulto = conCatalogo([...hastaEps, texto("2"), texto("40"), texto(n("40")), texto("1"), media("o"), media("h"), texto("listo")]);
    expect(adulto.estado.paso).toBe("PREFERENCIA");
    const menor = conCatalogo([...hastaEps, texto("2"), texto("17"), texto(n("17")), texto("1"), media("o"), media("h"), texto("listo")]);
    expect(menor.estado.paso).toBe("OPS");
  });

  it("terapia (continuidad): solo última asistencia y plan", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("2"), texto("10/11")]);
    expect(r.estado.paso).toBe("PLAN");
    expect(campos(r.acciones)).toMatchObject({ ultima_asistencia: "2026-11-10", plan_estado: "REQUERIDO_PENDIENTE" });
    const conPlan = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("2"), texto("10/11"), media("p")]);
    expect(conPlan.acciones.filter((a) => a.tipo === "encolar")).toEqual([{ tipo: "encolar", mediaId: "p", tipoDocumento: "PLAN" }]);
    expect(conPlan.estado.paso).toBe("PREFERENCIA");
  });

  it("terapia con más de 20 días sin asistir: renovar con medicina general y termina", () => {
    const r = conCatalogo([...hastaEps, texto("2"), texto("44"), texto("4"), texto("hace 3 semanas")]);
    expect(r.estado.paso).toBe("FINAL");
    expect(r.respuestas.at(-1)).toBe(M.continuidadVencida(21));
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "CONTINUIDAD_VENCIDA")).toBe(true);
    expect(r.acciones.some((a) => a.tipo === "encolar")).toBe(false);
  });

  it("terapia: si manda el plan antes de la fecha no se lo vuelve a pedir", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("2"), media("p"), texto("ayer")]);
    expect(r.estado.paso).toBe("PREFERENCIA");
    expect(campos(r.acciones).plan_estado).toBeUndefined();
  });

  it("fecha que no se entiende se vuelve a pedir", () => {
    const r = conCatalogo([...hastaEps, texto("1"), texto("44"), texto("2"), texto("la otra semana")]);
    expect(r.estado.paso).toBe("ULTIMA_ASISTENCIA");
    expect(r.respuestas.at(-1)).toBe(M.ultimaAsistenciaInvalida);
  });
});

describe("flujo corto: un saludo y el paciente envía todo", () => {
  const recolectando = (minutos = 0, extra: Partial<Estado["datos"]> = {}): Estado => ({
    paso: "RECOLECTANDO",
    datos: { inicio: new Date(new Date(AHORA).getTime() - minutos * 60_000).toISOString(), ...extra },
  });

  it("el primer mensaje después del saludo crea la solicitud; datos y documentos se recogen en silencio", () => {
    const r = procesar(recolectando(), texto("Mi cédula es 1.000.000.020 y me llamo Laura Prueba Veinte"), ctx());
    expect(r.acciones).toEqual([
      { tipo: "crearSolicitud" },
      { tipo: "actualizar", campos: { documento: "1000000020", nombre: "Laura Prueba Veinte" } },
    ]);
    expect(r.respuestas).toEqual([]);
    const doc = procesar({ ...r.estado }, media("m1"), ctx({ documento: "1000000020", nombre: "Laura Prueba Veinte" }));
    expect(doc.acciones).toEqual([{ tipo: "encolar", mediaId: "m1", tipoDocumento: "DESCONOCIDO" }]);
    expect(doc.respuestas).toEqual([]);
  });

  it("lo escrito en el primer mensaje se guarda solo cuando el paciente continúa (aceptación)", () => {
    const r1 = procesar(ESTADO_INICIAL, texto("Buenas, cita para mi mamá, el paciente es María de los Ángeles Prueba Ruiz cc 31.456.789"), ctx());
    expect(r1.respuestas).toEqual([M.saludo]);
    expect(r1.acciones).toEqual([]);
    const r2 = procesar(r1.estado, media("m1"), ctx());
    expect(r2.acciones).toEqual([
      { tipo: "crearSolicitud" },
      { tipo: "actualizar", campos: { documento: "31456789", nombre: "María de los Ángeles Prueba Ruiz" } },
      { tipo: "encolar", mediaId: "m1", tipoDocumento: "DESCONOCIDO" },
    ]);
    expect(r2.estado.datos.pendiente).toBeUndefined();
  });

  it("un documento enviado como primer mensaje se encola al aceptar", () => {
    const r1 = procesar(ESTADO_INICIAL, media("m0"), ctx());
    expect(r1.acciones).toEqual([]);
    const r2 = procesar(r1.estado, texto("Ana Prueba Torres 1000000023"), ctx());
    expect(r2.acciones).toEqual([
      { tipo: "crearSolicitud" },
      { tipo: "encolar", mediaId: "m0", tipoDocumento: "DESCONOCIDO" },
      { tipo: "actualizar", campos: { documento: "1000000023", nombre: "Ana Prueba Torres" } },
    ]);
  });

  it("pedir un asesor avisa al equipo y responde una vez cada media hora", () => {
    const r = procesar(recolectando(2, { solicitudCreada: true }), texto("quiero hablar con un asesor"), ctx());
    expect(r.respuestas).toEqual([M.persona]);
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "SOLICITA_PERSONA")).toBe(true);
    const otra = procesar(r.estado, texto("asesor por favor"), ctx());
    expect(otra.respuestas).toEqual([]);
    expect(procesar(recolectando(2, { solicitudCreada: true }), texto("la cita es para otra persona"), ctx()).respuestas).toEqual([]);
  });

  it("si pide un asesor en el primer mensaje, la alerta sale al aceptar", () => {
    const r1 = procesar(ESTADO_INICIAL, texto("hola, me comunica con un asesor"), ctx());
    expect(r1.respuestas).toEqual([M.saludo, M.persona]);
    expect(r1.acciones).toEqual([]);
    const r2 = procesar(r1.estado, texto("sí, sigo"), ctx());
    expect(r2.acciones.filter((a) => a.tipo === "alerta").map((a) => (a as { codigo: string }).codigo)).toEqual(["SOLICITA_PERSONA"]);
    expect(r2.respuestas).toEqual([]);
  });

  it("un «no» al aviso de datos no crea la solicitud y descarta lo del primer mensaje", () => {
    const r1 = procesar(ESTADO_INICIAL, texto("Ana Prueba Torres 1000000023"), ctx());
    for (const no of ["No", "no acepto", "No autorizo", "cancelar"]) {
      const r2 = procesar(r1.estado, texto(no), ctx());
      expect(r2.acciones).toEqual([]);
      expect(r2.estado).toEqual(ESTADO_INICIAL);
      expect(r2.respuestas).toEqual([no === "cancelar" ? M.cancelada : M.consentimientoRechazado]);
    }
  });

  it("después de cancelar, el siguiente mensaje recibe el saludo y empieza de nuevo", () => {
    const c = procesar(recolectando(1, { solicitudCreada: true }), texto("ya no"), ctx());
    const r = procesar(c.estado, texto("perdón, sí quiero la cita"), ctx());
    expect(r.respuestas).toEqual([M.saludo]);
    expect(r.estado.paso).toBe("RECOLECTANDO");
  });

  it("cancelar con la solicitud completa avisa al equipo", () => {
    const final: Estado = { paso: "FINAL", datos: { inicio: AHORA, solicitudCreada: true, completa: true, recordado: AHORA } };
    const r = procesar(final, texto("Cancelar"), ctx());
    expect(r.respuestas).toEqual([M.cancelada]);
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "PACIENTE_DESISTE")).toBe(true);
    expect(r.estado).toEqual(ESTADO_INICIAL);
  });

  it("con dos números de documento no adivina: pregunta cuál es el del paciente", () => {
    const r = procesar(recolectando(1, { solicitudCreada: true }), texto("Mi cédula es 1000000030 pero la cita es para mi hijo TI 1100000031"), ctx());
    expect(r.respuestas).toEqual([M.documentoAmbiguo]);
    expect(r.acciones).toEqual([]);
    const r2 = procesar(r.estado, texto("1100000031"), ctx());
    expect(r2.acciones).toEqual([{ tipo: "actualizar", campos: { documento: "1100000031" } }]);
    const inicio = procesar(ESTADO_INICIAL, texto("cc 1000000030 y TI 1100000031"), ctx());
    expect(inicio.respuestas).toEqual([M.saludo, M.documentoAmbiguo]);
    expect(inicio.estado.datos.pendiente).toBeUndefined();
  });

  it("NUEVA a mitad de la solicitud explica que la actual sigue abierta", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("NUEVA"), ctx({ documento: "1" }));
    expect(r.respuestas).toEqual([M.nuevaEnCurso]);
    expect(r.acciones).toEqual([]);
  });

  it("«no tengo la orden» recibe una orientación, una vez cada media hora", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("No tengo la orden todavía"), ctx());
    expect(r.respuestas).toEqual([M.faltaOrden]);
    expect(procesar(r.estado, texto("no tengo la orden"), ctx()).respuestas).toEqual([]);
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("no tengo la historia"), ctx()).respuestas).toEqual([M.faltaHistoria]);
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("no tengo plan"), ctx()).respuestas).toEqual([M.sinPlan]);
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("no la tengo"), ctx()).respuestas).toEqual([]);
  });

  it("el paciente puede corregir la cédula o el nombre diciendo que corrige", () => {
    const base = ctx({ documento: "1000000050", nombre: "Andres Prueba" });
    const c = procesar(recolectando(3, { solicitudCreada: true }), texto("Perdón, me equivoqué, la cédula es 1000000051"), base);
    expect(c.acciones).toEqual([{ tipo: "actualizar", campos: { documento: "1000000051" } }]);
    expect(c.respuestas).toEqual([M.datoCorregido]);
    const n = procesar(recolectando(3, { solicitudCreada: true }), texto("Corrijo: el nombre completo es Andrés Felipe Prueba Soto"), base);
    expect(n.acciones).toEqual([{ tipo: "actualizar", campos: { nombre: "Andrés Felipe Prueba Soto" } }]);
    // Sin decir que corrige, no se cambia lo que ya estaba.
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("1000000099"), base).acciones).toEqual([]);
  });

  it("frases claras de desistir cancelan; «ya no me duele» no", () => {
    for (const frase of ["ya no quiero la cita, gracias", "Desisto de la cita", "cancelen la solicitud", "ya no necesito la terapia"]) {
      const r = procesar(recolectando(3, { solicitudCreada: true }), texto(frase), ctx());
      expect(r.respuestas, frase).toEqual([M.cancelada]);
    }
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("ya no me duele tanto pero necesito la terapia"), ctx()).respuestas).toEqual([]);
  });

  it("une un nombre de pila suelto con los apellidos del mensaje siguiente", () => {
    const r1 = procesar(recolectando(1, { solicitudCreada: true }), texto("Juan"), ctx());
    expect(r1.acciones).toEqual([]);
    const r2 = procesar(r1.estado, texto("Prueba Gómez"), ctx());
    expect(r2.acciones).toEqual([{ tipo: "actualizar", campos: { nombre: "Juan Prueba Gómez" } }]);
    const r3 = procesar(r1.estado, texto("Juan Prueba Gómez"), ctx());
    expect(r3.acciones).toEqual([{ tipo: "actualizar", campos: { nombre: "Juan Prueba Gómez" } }]);
  });

  it("«no es X sino Y» corrige la cédula", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("No es 1000000070 sino 1000000071"), ctx({ documento: "1000000070" }));
    expect(r.acciones).toEqual([{ tipo: "actualizar", campos: { documento: "1000000071" } }]);
    expect(r.respuestas).toEqual([M.datoCorregido]);
  });

  it("un documento que llega mucho después de completar avisa al equipo y al paciente", () => {
    const hace = (min: number) => new Date(new Date(AHORA).getTime() - min * 60_000).toISOString();
    const final: Estado = { paso: "FINAL", datos: { inicio: hace(300), solicitudCreada: true, completa: true, recordado: hace(298), ultimaEntrada: hace(298) } };
    const r = procesar(final, media("m5"), ctx());
    expect(r.respuestas).toEqual([M.documentoExtra]);
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "DOCUMENTO_DESPUES_DE_COMPLETA")).toBe(true);
    expect(procesar(r.estado, media("m6"), ctx()).respuestas).toEqual([]);
  });

  it("no repite lo que falta más de 3 veces por solicitud", () => {
    let estado = recolectando(0, { solicitudCreada: true });
    const enviados: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const ahora = new Date(new Date(AHORA).getTime() + i * 31 * 60_000).toISOString();
      const r = procesar(estado, texto("hola"), { ahora, solicitud: null });
      enviados.push(...r.respuestas);
      estado = r.estado;
    }
    expect(enviados).toHaveLength(3);
  });

  it("frases que siguen con otra cosa no cancelan; cambiar una cita asignada avisa al equipo", () => {
    const sigue = procesar(recolectando(3, { solicitudCreada: true }), texto("No quiero continuar con la orden vieja, les mando la nueva"), ctx());
    expect(sigue.respuestas).toEqual([]);
    expect(sigue.estado.paso).toBe("RECOLECTANDO");
    const cambio = procesar(recolectando(3, { solicitudCreada: true }), texto("Necesito cancelar la cita del martes y pedir otra"), ctx());
    expect(cambio.respuestas).toEqual([M.cambioCita]);
    expect(cambio.acciones.some((a) => a.tipo === "alerta" && a.codigo === "CAMBIO_CITA")).toBe(true);
    expect(cambio.estado.paso).toBe("RECOLECTANDO");
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("no quiero continuar"), ctx()).respuestas).toEqual([M.cancelada]);
  });

  it("otro familiar no reemplaza los datos del paciente; «la cita es para mi hijo» sí", () => {
    const base = ctx({ documento: "1000000091", nombre: "Pedro Prueba Mora" });
    const otro = procesar(recolectando(3, { solicitudCreada: true }), texto("Disculpe, mi hija también necesita: Sara Prueba Mora TI 1100000092"), base);
    expect(otro.acciones).toEqual([]);
    expect(otro.respuestas).toEqual([M.otroPaciente]);
    const mama = ctx({ documento: "1000000103" });
    const hijo = procesar(recolectando(3, { solicitudCreada: true }), texto("La cita es para mi hijo Samuel Prueba Ortiz, TI 1100000104"), mama);
    expect(hijo.acciones).toEqual([{ tipo: "actualizar", campos: { documento: "1100000104", nombre: "Samuel Prueba Ortiz" } }]);
  });

  it("«además…» o «¿también…?» sin mencionar a otra persona no es otro paciente", () => {
    const base = ctx({ documento: "1000000110", nombre: "Olga Prueba Niño" });
    expect(procesar(recolectando(2, { solicitudCreada: true }), texto("Además, la cita es para fisioterapia"), base).respuestas).toEqual([]);
    expect(procesar(recolectando(2, { solicitudCreada: true }), texto("¿También necesitan la historia para la cita?"), base).respuestas).toEqual([]);
    expect(procesar(recolectando(2, { solicitudCreada: true }), texto("Mi esposo también necesita cita"), base).respuestas).toEqual([M.otroPaciente]);
    expect(procesar(recolectando(2, { solicitudCreada: true }), texto("También necesita cita mi esposo"), base).respuestas).toEqual([M.otroPaciente]);
  });

  it("cambio de cita en el primer mensaje: responde y la alerta sale al continuar", () => {
    for (const primero of ["Buenas tardes, necesito cancelar mi cita del martes", "Cancelar"]) {
      const r1 = procesar(ESTADO_INICIAL, texto(primero), ctx());
      expect(r1.respuestas).toEqual([M.saludo, M.cambioCita]);
      const r2 = procesar(r1.estado, texto("Soy Marta Prueba Gil, cc 1000000116"), ctx());
      expect(r2.acciones.some((a) => a.tipo === "alerta" && a.codigo === "CAMBIO_CITA")).toBe(true);
    }
  });

  it("con la solicitud completa: corregir actualiza y avisa; «nueva solicitud para mi hijo…» guarda sus datos", () => {
    const final: Estado = { paso: "FINAL", datos: { inicio: AHORA, solicitudCreada: true, completa: true, recordado: AHORA, ultimaEntrada: AHORA } };
    const c = procesar(final, texto("Perdón, la cédula correcta es 1000000118"), ctx({ documento: "1000000117", nombre: "Nubia Prueba Rey" }));
    expect(c.respuestas).toEqual([M.datoCorregido]);
    expect(c.acciones).toContainEqual({ tipo: "actualizar", campos: { documento: "1000000118" } });
    expect(c.acciones.some((a) => a.tipo === "alerta" && a.codigo === "DATO_CORREGIDO")).toBe(true);
    const n = procesar(final, texto("Nueva solicitud por favor, para mi hijo Mateo Prueba Soto TI 1100000115"), ctx());
    expect(n.respuestas).toEqual([M.saludo]);
    expect(n.estado.datos.pendiente).toEqual({ documento: "1100000115", nombre: "Mateo Prueba Soto" });
    const sigue = procesar(n.estado, media("m1"), ctx());
    expect(sigue.acciones).toContainEqual({ tipo: "actualizar", campos: { documento: "1100000115", nombre: "Mateo Prueba Soto" } });
  });

  it("PROMOVER no presta urgencias: «es urgente» no cambia nada y los datos del mensaje se guardan", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("Es urgente, mi papá Pedro Prueba Ruiz cc 1000000134 no puede caminar"), ctx());
    expect(r.respuestas).toEqual([]);
    expect(r.acciones).toEqual([{ tipo: "actualizar", campos: { documento: "1000000134", nombre: "Pedro Prueba Ruiz" } }]);
    expect(procesar(ESTADO_INICIAL, texto("Hola, es urgente"), ctx()).respuestas).toEqual([M.saludo]);
  });

  it("cambio de cita con datos: avisa al equipo y guarda los datos", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("Quiero reprogramar la cita de Marta Prueba Gil, cc 1000000135"), ctx());
    expect(r.respuestas).toEqual([M.cambioCita]);
    expect(r.acciones).toContainEqual({ tipo: "actualizar", campos: { documento: "1000000135", nombre: "Marta Prueba Gil" } });
  });

  it("EPS que no se atiende: avisa una vez, la registra como OTRA y alerta al equipo", () => {
    const r = procesar(recolectando(3, { solicitudCreada: true }), texto("Mi EPS es Sanitas, Nelly Prueba Paz 1000000138"), ctx());
    expect(r.respuestas).toEqual([M.epsFueraDeAlcance]);
    expect(r.acciones).toContainEqual({ tipo: "actualizar", campos: { eps: "OTRA", eps_texto: "Sanitas" } });
    expect(r.acciones.some((a) => a.tipo === "alerta" && a.codigo === "EPS_FUERA_DE_ALCANCE")).toBe(true);
    expect(procesar(recolectando(3, { solicitudCreada: true }), texto("Es de Salud Total, no de Sanitas"), ctx()).respuestas).toEqual([]);
    const inicio = procesar(ESTADO_INICIAL, texto("Hola, tengo Sura"), ctx());
    expect(inicio.respuestas).toEqual([M.saludo, M.epsFueraDeAlcance]);
    expect(procesar(inicio.estado, texto("ok sigo"), ctx()).acciones).toContainEqual({ tipo: "actualizar", campos: { eps: "OTRA", eps_texto: "Sura" } });
  });

  it("«Nueva EPS» es una EPS, no el comando NUEVA", () => {
    const r = procesar(recolectando(2, { solicitudCreada: true }), texto("Nueva EPS"), ctx({ documento: "1" }));
    expect(r.respuestas).toEqual([M.epsFueraDeAlcance]);
    const final: Estado = { paso: "FINAL", datos: { inicio: AHORA, solicitudCreada: true, completa: true, recordado: AHORA, ultimaEntrada: AHORA } };
    const f = procesar(final, texto("Nueva EPS"), ctx());
    expect(f.acciones.some((a) => a.tipo === "nuevaSolicitud")).toBe(false);
    expect(f.respuestas).toEqual([M.epsFueraDeAlcance]);
  });

  it("«No quiero seguir, pásame con un asesor» pide una persona, no cancela", () => {
    const r = procesar(recolectando(2, { solicitudCreada: true }), texto("No quiero seguir, pásame con un asesor"), ctx());
    expect(r.respuestas).toEqual([M.persona]);
    expect(r.estado.paso).toBe("RECOLECTANDO");
  });

  it("«Ya no, cancelar» cancela aunque venga separado por comas", () => {
    const r = procesar(recolectando(1, {}), texto("Ya no, cancelar"), ctx());
    expect(r.respuestas).toEqual([M.cancelada]);
    expect(r.acciones).toEqual([]);
    const c = procesar(recolectando(1, { solicitudCreada: true }), texto("ya no, cancelar"), ctx());
    expect(c.acciones.some((a) => a.tipo === "alerta" && a.codigo === "PACIENTE_DESISTE")).toBe(true);
  });

  it("la EPS de la clínica o la EPS anterior no cuentan como la del paciente", () => {
    for (const frase of ["Me atendieron en la clínica Sura, la orden es de allá", "Antes tenía Sanitas pero me pasé"]) {
      const r = procesar(recolectando(2, { solicitudCreada: true }), texto(frase), ctx());
      expect(r.respuestas, frase).toEqual([]);
      expect(r.acciones.some((a) => a.tipo === "alerta"), frase).toBe(false);
    }
  });

  it("«Ok, gracias» después del saludo no crea la solicitud", () => {
    const r = procesar(recolectando(1, {}), texto("Ok, gracias"), ctx());
    expect(r.acciones).toEqual([]);
    expect(r.estado.datos.solicitudCreada).toBeUndefined();
  });

  it("«gracias», «ok» o un emoji no reciben respuesta (ni saludo nuevo ni estado)", () => {
    for (const c of ["Gracias por la atención", "ok", "👍", "Muchas gracias"]) {
      const r = procesar(ESTADO_INICIAL, texto(c), ctx());
      expect(r.respuestas, c).toEqual([]);
      expect(r.estado).toEqual(ESTADO_INICIAL);
    }
    const final: Estado = { paso: "FINAL", datos: { inicio: AHORA, solicitudCreada: true, completa: true, recordado: "2026-11-15T07:00:00.000Z", ultimaEntrada: "2026-11-15T07:00:00.000Z" } };
    expect(procesar(final, texto("Gracias"), ctx()).respuestas).toEqual([]);
  });

  it("el nombre de pila se conserva entre mensajes («Juan», cédula, «Prueba Gómez»; «Mi nombre es María»)", () => {
    const r1 = procesar(recolectando(1, { solicitudCreada: true }), texto("Juan"), ctx());
    const r2 = procesar(r1.estado, texto("1000000090"), ctx());
    const r3 = procesar(r2.estado, texto("Prueba Gómez"), ctx({ documento: "1000000090" }));
    expect(r3.acciones).toEqual([{ tipo: "actualizar", campos: { nombre: "Juan Prueba Gómez" } }]);
    const m1 = procesar(recolectando(1, { solicitudCreada: true }), texto("Mi nombre es María"), ctx());
    const m2 = procesar(m1.estado, texto("Gómez Prueba"), ctx());
    expect(m2.acciones).toEqual([{ tipo: "actualizar", campos: { nombre: "María Gómez Prueba" } }]);
    const b1 = procesar(recolectando(1, { solicitudCreada: true }), texto("Bueno"), ctx());
    expect(b1.estado.datos.nombreParcial).toBeUndefined();
  });

  it("si anuncia que envía un documento, no le recuerda lo que falta", () => {
    expect(procesar(recolectando(50, { solicitudCreada: true }), texto("Perdón la demora, aquí va la orden"), ctx()).respuestas).toEqual([]);
  });

  it("no declara completa mientras quede un documento por leer, y avisa si uno salió ilegible", () => {
    const sol = ctx({ documento: "1", nombre: "Ana Prueba" });
    const leyendo = [{ tipo_documento: "PLAN", estado: "COMPLETADO" }, { tipo_documento: "DESCONOCIDO", estado: "PENDIENTE" }];
    expect(procesar(recolectando(5, { solicitudCreada: true }), texto("listo"), { ...sol, documentos: leyendo }).respuestas).toEqual([]);
    const ilegible = [{ tipo_documento: "PLAN", estado: "COMPLETADO" }, { tipo_documento: "DESCONOCIDO", estado: "REENVIO_REQUERIDO" }];
    expect(procesar(recolectando(5, { solicitudCreada: true }), texto("listo"), { ...sol, documentos: ilegible }).respuestas).toEqual([M.recibidoTodoConIlegible]);
  });

  it("antes de media hora no responde aunque falte algo", () => {
    const r = procesar(recolectando(10, { solicitudCreada: true }), texto("hola?"), ctx());
    expect(r.respuestas).toEqual([]);
  });

  it("después de media hora le dice qué falta, una vez cada media hora", () => {
    const docs = [{ tipo_documento: "ORDEN", estado: "COMPLETADO" }];
    const r = procesar(recolectando(40, { solicitudCreada: true }), texto("hola?"), { ...ctx({ documento: "1000000020" }), documentos: docs });
    expect(r.respuestas).toEqual([M.faltan("el nombre completo y la historia clínica")]);
    const otra = procesar(r.estado, texto("??"), { ...ctx({ documento: "1000000020" }), documentos: docs });
    expect(otra.respuestas).toEqual([]);
  });

  it("si todo llegó, lo confirma y termina", () => {
    const docs = [{ tipo_documento: "ORDEN", estado: "COMPLETADO" }, { tipo_documento: "HISTORIA", estado: "COMPLETADO" }];
    const r = procesar(recolectando(5, { solicitudCreada: true }), texto("listo"), { ...ctx({ documento: "1", nombre: "Ana Prueba" }), documentos: docs });
    expect(r.estado.paso).toBe("FINAL");
    expect(r.respuestas).toEqual([M.recibidoTodo]);
  });

  it("continuidad: el plan de tratamiento basta", () => {
    const docs = [{ tipo_documento: "PLAN", estado: "COMPLETADO" }];
    const r = procesar(recolectando(5, { solicitudCreada: true }), texto("ya"), { ...ctx({ documento: "1", nombre: "Ana Prueba" }), documentos: docs });
    expect(r.respuestas).toEqual([M.recibidoTodo]);
  });

  it("si un documento no se pudo identificar, no inventa lo que falta: lo revisa el equipo", () => {
    const docs = [{ tipo_documento: "DESCONOCIDO", estado: "COMPLETADO" }];
    const r = procesar(recolectando(45, { solicitudCreada: true }), texto("hola"), { ...ctx({ documento: "1", nombre: "Ana Prueba" }), documentos: docs });
    expect(r.respuestas).toEqual([M.enRevision]);
  });

  const hace = (min: number) => new Date(new Date(AHORA).getTime() - min * 60_000).toISOString();

  it("mientras el paciente sigue enviando cosas no lo interrumpe, aunque haya pasado media hora", () => {
    const r = procesar(recolectando(50, { solicitudCreada: true, ultimaEntrada: hace(2) }), texto("aquí va otra foto"), ctx());
    expect(r.respuestas).toEqual([]);
  });

  it("si deja de escribir media hora y vuelve, le dice lo que falta", () => {
    const r = procesar(recolectando(90, { solicitudCreada: true, ultimaEntrada: hace(45) }), texto("buenas"), ctx({ documento: "1" }));
    expect(r.respuestas).toEqual([M.faltan("el nombre completo, la orden médica y la historia clínica (o, si ya estás en terapias, solo el plan de tratamiento)")]);
  });

  it("si pregunta por su proceso pasada la media hora del saludo, responde aunque haya escrito hace poco", () => {
    const r = procesar(recolectando(40, { solicitudCreada: true, ultimaEntrada: hace(1) }), texto("¿qué me falta?"), ctx({ documento: "1", nombre: "Ana Prueba" }));
    expect(r.respuestas).toEqual([M.faltan("la orden médica y la historia clínica (o, si ya estás en terapias, solo el plan de tratamiento)")]);
  });

  it("terminada la solicitud, no responde a un «gracias» ni a documentos extra; si vuelve después, le da el estado", () => {
    const final = (extra: Partial<Estado["datos"]>): Estado => ({ paso: "FINAL", datos: { inicio: hace(120), solicitudCreada: true, completa: true, ...extra } });
    expect(procesar(final({ recordado: hace(1), ultimaEntrada: hace(1) }), texto("gracias"), ctx()).respuestas).toEqual([]);
    const doc = procesar(final({ recordado: hace(1), ultimaEntrada: hace(1) }), media("m9"), ctx());
    expect(doc.respuestas).toEqual([]);
    expect(doc.acciones).toEqual([{ tipo: "encolar", mediaId: "m9", tipoDocumento: "DESCONOCIDO" }]);
    expect(procesar(final({ recordado: hace(60), ultimaEntrada: hace(60) }), texto("hola, cómo va mi cita"), ctx()).respuestas).toEqual([M.solicitudCompleta]);
  });

  it("cancelar sigue funcionando", () => {
    const c = procesar(recolectando(1, { solicitudCreada: true }), texto("cancelar"), ctx());
    expect(c.estado).toEqual(ESTADO_INICIAL);
    expect(c.respuestas).toEqual([M.cancelada]);
    expect(c.acciones.map((a) => a.tipo)).toEqual(["alerta", "nuevaSolicitud"]);
  });

  it("el mismo aviso (audio) no se repite en media hora", () => {
    const a1 = procesar(recolectando(1, { solicitudCreada: true }), { tipo: "audio" }, ctx());
    expect(a1.respuestas).toEqual([M.audio]);
    expect(procesar(a1.estado, { tipo: "audio" }, ctx()).respuestas).toEqual([]);
    const tarde = { ...a1.estado, datos: { ...a1.estado.datos, avisoFormato: new Date(new Date(AHORA).getTime() - 31 * 60_000).toISOString() } };
    expect(procesar(tarde, { tipo: "audio" }, ctx()).respuestas).toEqual([M.audio]);
  });
});
