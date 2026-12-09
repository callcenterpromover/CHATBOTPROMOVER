// Conversación guiada: diálogos completos con el catálogo de prueba. Datos ficticios.
import { describe, expect, it } from "vitest";
import { CATALOGO_PRUEBA } from "../horarios.prueba";
import { despuesDeDocumentos } from "./guiado";
import { detectarEdad, detectarEps, detectarFechaNacimiento, edadEn, detectarFamilia, detectarIntencion, detectarPreferencia } from "./intencion";
import { M } from "./mensajes";
import { ESTADO_INICIAL, procesar, type Accion, type CamposSolicitud, type Entrada, type Estado, type SolicitudContexto } from "./motor";
import type { DocumentoRecibido } from "./recoleccion";
import { ES_NUEVA, normalizar, REFIERE_FOTO } from "./texto";

const AHORA = "2026-11-15T10:00:00.000Z";

/** Chat de prueba: guarda el estado como la base. `docs([...])` = el OCR terminó de leer esos documentos. */
function chat(catalogo = CATALOGO_PRUEBA as typeof CATALOGO_PRUEBA | null) {
  let estado: Estado = ESTADO_INICIAL;
  let sol: SolicitudContexto = null;
  let documentos: DocumentoRecibido[] = [];
  const acciones: Accion[] = [];
  let ahora = AHORA;
  const aplicar = (r: { estado: Estado; respuestas: string[]; acciones: Accion[] }) => {
    estado = r.estado;
    for (const a of r.acciones) {
      acciones.push(a);
      if (a.tipo === "crearSolicitud") sol = {};
      if (a.tipo === "nuevaSolicitud") { sol = null; documentos = []; }
      if (a.tipo === "actualizar") sol = { ...(sol ?? {}), ...a.campos };
      if (a.tipo === "encolar") documentos.push({ tipo_documento: "DESCONOCIDO", estado: "PENDIENTE" });
    }
    expect(r.respuestas.length).toBeLessThanOrEqual(1); // una sola respuesta por mensaje
    return r.respuestas[0] ?? "";
  };
  const ctx = () => ({ ahora, solicitud: sol, catalogo, documentos, campos: [] });
  const enviar = (e: Entrada) => aplicar(procesar(estado, e, ctx()));
  const cargar = (tipos: string[], leidos: CamposSolicitud) => {
    const vacios = Object.fromEntries(Object.entries(leidos).filter(([k]) => (sol as Record<string, unknown> | null)?.[k] == null));
    if (sol) sol = { ...vacios, ...sol };
    documentos = tipos.map((x) => ({ tipo_documento: x === "BORROSA" ? "DESCONOCIDO" : x, estado: x === "BORROSA" ? "REENVIO_REQUERIDO" : x === "PENDIENTE" ? "PENDIENTE" : "COMPLETADO" }));
  };
  return {
    di: (t: string) => enviar({ tipo: "texto", texto: t }),
    foto: (texto?: string) => enviar({ tipo: "media", mediaId: "m", ...(texto ? { texto } : {}) }),
    audio: () => enviar({ tipo: "audio" }),
    docs: (tipos: string[], leidos: CamposSolicitud = {}) => {
      cargar(tipos, leidos);
      return aplicar(despuesDeDocumentos(estado, ctx()));
    },
    /** El OCR terminó pero el aviso todavía no salió (el paciente escribe en ese instante). */
    leidos: (tipos: string[], leidos: CamposSolicitud = {}) => cargar(tipos, leidos),
    pasan: (min: number) => { ahora = new Date(new Date(ahora).getTime() + min * 60_000).toISOString(); },
    get sol() { return sol as NonNullable<SolicitudContexto>; },
    get paso() { return estado.paso; },
    get creada() { return acciones.some((a) => a.tipo === "crearSolicitud"); },
    get acciones() { return acciones; },
    alertas: () => acciones.filter((a) => a.tipo === "alerta").map((a) => (a as { codigo: string }).codigo),
  };
}

describe("diálogos completos", () => {
  it("cita nueva: entiende, informa horarios, pide, confirma y registra sin prometer cita", () => {
    const c = chat();
    expect(c.di("Hola")).toContain(M.g.menu);
    expect(c.creada).toBe(false);
    // Primero los documentos; el bot confirma lo que leyó y después pregunta lo que falta.
    expect(c.di("Quiero agendar una cita de ortopedia")).toContain(M.g.pedirDocumentos);
    c.foto();
    const r = c.docs(["ORDEN", "HISTORIA"], { nombre: "Laura Prueba Gómez", documento: "1000000020", eps: "SOS", servicio_texto: "Ortopedia" });
    for (const x of ["Recibí la orden médica y la historia clínica", "Laura Prueba Gómez", "1000000020", "SOS", "Ortopedia", "¿Es correcto?"]) expect(r).toContain(x);
    expect(c.di("sí")).toContain(M.g.fechaNacimiento);
    expect(c.di("45")).toContain(M.g.fechaNacimiento); // la edad no sirve: se pide la fecha
    expect(c.di("15/03/1981")).toContain("Martes, de 7:00 a. m. a 12:00 p. m.");
    const fin = c.di("el martes");
    for (const x of ["Así quedó tu solicitud", "Laura Prueba Gómez", "Martes", "todavía no está confirmada"]) expect(fin.toLowerCase()).toContain(x.toLowerCase());
    expect(c.paso).toBe("FINAL");
    expect(c.sol).toMatchObject({ documento: "1000000020", nombre: "Laura Prueba Gómez", eps: "SOS", servicio_cita_id: 6, edad: 45, fecha_nacimiento: "1981-03-15", preferencia_horario: "Martes" });
  });

  it("lo que el paciente ya dijo no se vuelve a preguntar", () => {
    const c = chat();
    const r = c.di("Buenas, soy Ana Prueba Lugo cc 1000000030, tengo SOS y necesito valoración de fisioterapia");
    expect(r).toContain(M.saludo);
    expect(r).toContain(M.g.pedirDocumentos);
    expect(c.creada).toBe(false); // todavía no ha seguido después del aviso
    c.foto();
    expect(c.creada).toBe(true);
    expect(c.docs(["ORDEN", "HISTORIA"])).toContain("Ana Prueba Lugo"); // confirma lo que ya dijo, no lo vuelve a pedir
    expect(c.di("sí")).toContain("Lunes y miércoles a viernes, de 7:00 a 11:15 a. m.");
    expect(c.sol).toMatchObject({ documento: "1000000030", nombre: "Ana Prueba Lugo", eps: "SOS", servicio_cita_id: 3 });
  });

  it("continuidad: última terapia y plan; más de 20 días renueva con la EPS", () => {
    const c = chat();
    expect(c.di("quiero continuar las terapias físicas, soy de salud total")).toContain(M.g.pedirPlan);
    c.foto();
    const leido = c.docs(["PLAN"], { nombre: "Mateo Prueba Ruiz", documento: "1000000021" });
    expect(leido).toContain("plan de tratamiento");
    expect(leido).toContain("Mateo Prueba Ruiz");
    expect(c.di("sí, todo bien")).toBe(M.ultimaAsistencia);
    c.di("ayer");
    expect(c.di("cualquiera")).toContain("Así quedó tu solicitud");
    expect(c.paso).toBe("FINAL");

    const v = chat();
    v.di("quiero continuar las terapias físicas, soy de salud total");
    v.foto();
    expect(v.docs(["PLAN"])).toContain(M.g.nadaLeido); // no leyó a quién: lo pregunta después
    expect(v.di("hace 2 meses")).toBe(M.continuidadVencida(60));
    expect(v.alertas()).toContain("CONTINUIDAD_VENCIDA");
    expect(v.acciones.some((a) => a.tipo === "actualizar" && a.campos.edad !== undefined)).toBe(false);
    expect(v.paso).toBe("INICIO");
  });
});

describe("preguntas del paciente", () => {
  it("horarios sin crear solicitud, y de ahí puede pedir la cita", () => {
    const c = chat();
    expect(c.di("¿Cuáles son los horarios?")).toContain(M.g.horariosDeQue);
    expect(c.di("terapia respiratoria")).toContain("de 11:00 a 11:40 a. m.");
    expect(c.creada).toBe(false);
    expect(c.di("sí")).toContain("orden médica");
    expect(c.creada).toBe(true);
  });

  it("niños y adultos se muestran aparte si no se sabe la edad", () => {
    const r = chat().di("horarios de fonoaudiología");
    expect(r).toContain("Niños: Lunes a viernes, de 7:00 a 8:30 a. m.");
    expect(r).toContain("Adultos: Lunes y miércoles, de 1:15 a 1:30 p. m.");
  });

  it("servicio sin horarios cargados o sin Agendas: no inventa", () => {
    expect(chat({ ...CATALOGO_PRUEBA, franjas: [] }).di("horarios de terapia respiratoria")).toContain("los confirma el equipo");
    expect(chat(null).di("horarios de terapia respiratoria")).toContain("los confirma el equipo");
  });

  it("requisitos y estado se responden y se retoma el paso pendiente", () => {
    const c = chat();
    expect(c.di("¿Qué documentos necesito?")).toContain(M.g.requisitos);
    expect(c.creada).toBe(false);
    c.di("fisioterapia primera vez, salud total");
    expect(c.di("¿Y entonces?")).toContain("orden médica");
    expect(c.di("Nunca responden")).toContain(M.g.vasAsi);
    expect(c.di("?")).toContain(M.g.vasAsi);
    expect(c.di("listo?")).toContain(M.g.vasAsi);
    expect(c.sol.nombre).toBeUndefined(); // una queja no es un nombre
    expect(chat().di("¿ya me asignaron la cita?")).toContain("no veo las citas ya asignadas");
  });

  it("después de registrada sigue respondiendo, y un «gracias» no recibe respuesta", () => {
    const c = chat();
    c.di("valoración de fisioterapia, salud total, Luis Prueba Ortiz 1000000034");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    c.di("ok");
    c.di("cualquiera");
    expect(c.paso).toBe("FINAL");
    expect(c.di("gracias")).toBe("");
    expect(c.di("¿cuáles son los horarios?")).toContain("Lunes a viernes, de 7:00 a. m. a 12:00 p. m.");
    expect(c.di("¿cuándo me llaman?")).toBe(M.solicitudCompleta);
    expect(c.di("Perdón, la cédula es 1000000035")).toBe(M.datoCorregido);
    expect(c.alertas()).toContain("DATO_CORREGIDO");
    expect(c.di("Nueva solicitud para mi hijo Mateo Prueba Soto TI 1100000115")).toContain(M.saludo);
    expect(c.acciones.some((a) => a.tipo === "nuevaSolicitud")).toBe(true);
    c.di("fisioterapia primera vez");
    expect(c.sol).toMatchObject({ documento: "1100000115", nombre: "Mateo Prueba Soto" });
  });

  it("no entiende: opciones, y a la segunda ofrece una persona", () => {
    const c = chat();
    c.di("hola");
    expect(c.di("asdf qwer")).toContain(M.g.noEntiendo);
    expect(c.di("bla bla")).toContain(M.g.noEntiendoPersona);
    expect(c.creada).toBe(false);
    expect(c.di("asesor")).toContain(M.persona);
    expect(c.alertas()).toEqual(["SOLICITA_PERSONA"]);
  });
});

describe("aceptación del aviso de datos", () => {
  it("el saludo trae el aviso y no guarda nada hasta que el paciente sigue", () => {
    expect(M.saludo).toContain("Ley 1581");
    const c = chat();
    c.di("Laura Prueba Gómez cc 1000000020");
    expect(c.acciones).toEqual([]);
    expect(c.di("No")).toBe(M.consentimientoRechazado);
    expect(c.paso).toBe("INICIO");
    expect(c.acciones).toEqual([]);
  });

  it("una foto como primer mensaje se encola cuando sigue", () => {
    const c = chat();
    expect(c.foto()).toContain(M.g.documentoGuardado);
    expect(c.acciones).toEqual([]);
    c.di("fisiatría");
    expect(c.acciones.map((a) => a.tipo)).toEqual(expect.arrayContaining(["crearSolicitud", "encolar"]));
  });

  it("cortesías sueltas no abren conversación ni crean solicitud", () => {
    for (const t of ["gracias", "ok", "👍"]) expect(chat().di(t)).toBe("");
    const c = chat();
    c.di("hola");
    expect(c.di("Ok, gracias")).toBe("");
    expect(c.creada).toBe(false);
  });
});

describe("documentos", () => {
  const hastaDocs = () => {
    const c = chat();
    c.di("valoración de fisioterapia, salud total, Luis Prueba Ortiz 1000000034");
    return c;
  };
  it("varias fotos: silencio mientras se leen y una sola respuesta al final", () => {
    const c = hastaDocs();
    expect(c.foto()).toBe("");
    expect(c.foto()).toBe("");
    expect(c.docs(["ORDEN", "PENDIENTE"])).toBe("");
    expect(c.docs(["ORDEN", "HISTORIA"])).toContain("¿Es correcto?");
  });
  it("solo la orden: pide la historia; no repite el mismo aviso", () => {
    const c = hastaDocs();
    c.foto();
    expect(c.docs(["ORDEN"])).toContain("Falta la historia clínica completa");
    expect(c.docs(["ORDEN"])).toBe("");
    expect(c.di("no tengo la historia")).toBe(M.faltaHistoria);
    expect(c.di("ya la mando")).toBe(M.g.espero);
  });
  it("foto ilegible y documento no identificado", () => {
    const c = hastaDocs();
    c.foto();
    expect(c.docs(["ORDEN", "BORROSA"])).toContain(M.g.unaNoSeLee);
    const d = hastaDocs();
    d.foto();
    expect(d.docs(["ORDEN", "DESCONOCIDO"])).toContain(M.g.documentosRevisa);
    expect(d.di("listo")).toContain("¿Es correcto?");
  });
  it("primero completa los documentos; si no leyó datos, los pregunta", () => {
    const c = chat();
    c.di("hola");
    c.foto();
    expect(c.docs(["ORDEN"])).toContain("Falta la historia clínica completa");
    const r = c.docs(["ORDEN", "HISTORIA"]);
    expect(r).toContain(M.g.nadaLeido);
    expect(r).toContain("¿Qué servicio necesita");
  });
  it("mientras lee, no repite la petición de documentos", () => {
    const c = chat();
    expect(c.foto()).toContain(M.g.documentoGuardado);
    expect(c.di("listo")).toBe(M.g.leyendoEnviados);
  });
});

describe("casos que atiende el equipo", () => {
  it("EPS fuera de alcance: avisa, pide los datos y cierra", () => {
    const c = chat();
    c.di("hola");
    c.di("cita de fisioterapia primera vez");
    expect(c.di("Nueva EPS")).toContain(M.epsFueraDeAlcance);
    expect(c.di("Nelly Prueba Paz 1000000032")).toBe(M.g.cierreOtraEps);
    expect(c.sol).toMatchObject({ eps: "OTRA", eps_texto: "Nueva EPS" });
    expect(c.alertas()).toEqual(["EPS_FUERA_DE_ALCANCE"]);
    expect(c.di("¿y ahora?")).toBe(M.g.cierreOtraEps);
  });
  it("Salud Total pide especialista: no da horarios y alerta", () => {
    const c = chat();
    expect(c.di("Quiero ortopedia, soy de salud total")).toContain(M.g.pedirDocumentos);
    c.foto();
    c.docs(["ORDEN", "HISTORIA"], { nombre: "Pedro Prueba Ruiz", documento: "1000000031" });
    expect(c.di("sí")).toContain(M.g.especialistaRevisa("Ortopedia"));
    expect(c.alertas()).toEqual(["ESPECIALISTA_OTRA_EPS"]);
  });
  it("menor de 16 con especialista: orienta a la EPS y ofrece otro servicio", () => {
    const c = chat();
    expect(c.di("ortopedia sos para mi hijo de 12 años")).toContain(M.g.pedirDocumentos);
    c.foto();
    c.docs(["ORDEN", "HISTORIA"], { nombre: "Tomás Prueba Gil", documento: "1100000040" });
    expect(c.di("sí")).toContain(M.g.fechaNacimiento); // «12 años» no se toma: se pide la fecha
    expect(c.di("2 de mayo de 2014")).toContain(M.g.menorEspecialista(16));
    expect(c.di("fonoaudiología")).toContain("te ayudo con fonoaudiología");
    expect(c.alertas()).toEqual(["MENOR_EDAD_ESPECIALISTA"]);
  });
  it("cambio de una cita asignada: alerta y pide los datos, no documentos", () => {
    const c = chat();
    expect(c.di("Necesito cancelar mi cita del martes")).toContain(M.cambioCita);
    expect(c.di("Marta Prueba Gil 1000000033")).toBe(M.g.cambioListo);
    expect(c.alertas()).toEqual(["CAMBIO_CITA"]);
  });
  it("frases parecidas que no cancelan ni cambian la EPS", () => {
    const c = chat();
    c.di("fisioterapia primera vez, Raquel Prueba Luna 1000000055");
    for (const x of ["ya no me duele tanto pero necesito la terapia", "Me atendieron en la clínica Sura", "No quiero seguir, pásame con un asesor"]) {
      expect(c.di(x), x).not.toContain(M.cancelada);
    }
    expect(c.sol.eps).toBeUndefined();
    expect(c.alertas()).toEqual(["SOLICITA_PERSONA"]);
  });
  it("«es urgente» no activa nada especial y los datos se guardan", () => {
    const c = chat();
    c.di("hola");
    c.di("Es urgente, mi papá Pedro Prueba Ruiz cc 1000000134 no puede caminar");
    expect(c.sol).toMatchObject({ documento: "1000000134", nombre: "Pedro Prueba Ruiz" });
    expect(c.alertas()).toEqual([]);
  });
  it("audio: lo explica una vez y retoma la pregunta", () => {
    const c = chat();
    c.di("fisioterapia primera vez");
    expect(c.audio()).toContain(M.audio);
    expect(c.audio()).toBe("");
    c.pasan(31);
    expect(c.audio()).toContain(M.audio);
  });
  it("desistir, otro familiar y NUEVA en curso", () => {
    const c = chat();
    c.di("fisioterapia primera vez, salud total, Pedro Prueba Mora 1000000091");
    c.foto();
    expect(c.di("Disculpe, mi hija también necesita: Sara Prueba Mora TI 1100000092")).toBe(M.g.otroPaciente("para *Pedro Prueba Mora*"));
    expect(c.sol.documento).toBe("1000000091");
    // SEGUIR: sigue con la actual.
    expect(c.di("seguir")).not.toContain("NUEVA");
    expect(c.di("ya no quiero la cita")).toBe(M.cancelada);
    expect(c.alertas()).toEqual(["PACIENTE_DESISTE"]);
    expect(c.di("hola")).toContain(M.saludo);
  });
  it("NUEVA a mitad de una solicitud: la actual queda guardada y se empieza otra", () => {
    const c = chat();
    c.di("fisioterapia primera vez, salud total, Pedro Prueba Mora 1000000091");
    c.foto();
    expect(c.di("la cita es para otro paciente")).toContain("*NUEVA*");
    const r = c.di("Nueva");
    expect(r).toContain(M.saludo);
    expect(c.alertas()).toContain("SOLICITUD_SIN_TERMINAR");
    expect(c.acciones.some((x) => x.tipo === "nuevaSolicitud")).toBe(true);
    expect(c.sol).toBeNull();
  });
});

describe("prueba real del 9 de diciembre", () => {
  const SERVICIO_OCR = "Consulta de primera vez por especialista en medicina fisica y rehabilitacion (bloqueo)";
  const leida = () => {
    const c = chat();
    c.di("Quiero una cita");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"], { documento: "1000000093", eps: "SOS", servicio_texto: SERVICIO_OCR });
    return c;
  };
  it("un día sin respuesta cancela la solicitud sin terminar: lo siguiente empieza de cero", () => {
    const c = leida();
    c.pasan(23 * 60);
    expect(c.di("hola")).toContain("1000000093"); // antes del día sigue la misma
    c.pasan(5 * 24 * 60);
    const r = c.di("Hola, tienen agenda para fisiatria?");
    expect(r.startsWith(`${M.saludo}\n\n${M.g.canceladaPorTiempo}`)).toBe(true);
    expect(r).not.toContain("1000000093");
    expect(c.alertas()).toContain("CANCELADA_SIN_RESPUESTA");
    expect(c.sol).toBeNull();
  });
  it("corrige el servicio escribiéndolo, aunque no esté en la lista", () => {
    const c = leida();
    const r = c.di("El servicio es Consulta de primera vez por especialista en medicina fisica y rehabilitacion (bloqueo - neurolisis)");
    expect(r).not.toContain("¿Cuál es el servicio correcto?");
    expect(c.sol.servicio_texto).toContain("neurolisis");
    expect(r).toContain("neurolisis"); // se vuelve a mostrar para confirmar
    // Diciendo solo qué está mal y luego el valor.
    const d = leida();
    expect(d.di("El servicio está mal")).toBe(M.g.corregirCampo.servicio);
    d.di("Bloqueo con neurolisis por fisiatra");
    expect(d.sol.servicio_texto).toBe("Bloqueo con neurolisis por fisiatra");
  });
  it("«horarios para esa cita» usa el servicio de la orden; no repite la lista de servicios", () => {
    const c = leida();
    expect(c.di("Cuales son los horarios para esa cita?")).toContain("*Fisiatr");
    const d = chat();
    d.di("horarios");
    expect(d.di("bloqueo neurolitico")).toBe(`${M.g.servicioNoEnLista}\n\n${M.g.menu}`);
  });
});

describe("prueba real del 3152227573", () => {
  it("confirmado el asesor, el bot no vuelve a responder en ese número (no interfiere con el equipo)", () => {
    const c = chat();
    c.di("buen dia");
    expect(c.di("5")).toBe(M.persona);
    expect(c.alertas()).toEqual(["SOLICITA_PERSONA"]);
    for (const m of ["5", "asesor", "hola", "quiero una cita", "con quien tengo el gusto?", "nadie me responde"]) expect(c.di(m), m).toBe("");
    expect(c.foto()).toBe("");
    expect(c.acciones.filter((a) => a.tipo === "encolar")).toEqual([]);
    c.pasan(5 * 24 * 60);
    expect(c.di("hola")).toBe(""); // tampoco se cancela por tiempo: sigue con el equipo
  });
  it("el primer mensaje pidiendo un asesor también registra la solicitud para que el equipo vea la alerta", () => {
    const c = chat();
    const r = c.di("quiero hablar con un asesor");
    expect(r).toContain(M.saludo);
    expect(r).toContain(M.persona);
    expect(c.creada).toBe(true);
    expect(c.alertas()).toEqual(["SOLICITA_PERSONA"]);
    expect(c.di("hola")).toBe("");
  });
  it("«hola buen día» a mitad de la conversación es un saludo, no «no te entendí»", () => {
    const c = chat();
    c.di("quiero una cita");
    const r = c.di("hola buen dia");
    expect(r).not.toContain(M.g.noEntiendo);
  });
  it("«¿con quién tengo el gusto?» y «¿hablo con Diego?»: se presenta como asistente virtual", () => {
    const c = chat();
    c.di("quiero una cita");
    expect(c.di("con quien tengo el gusto?")).toContain(M.g.soyBot);
    expect(c.di("Hablo con Diego?")).toContain(M.g.soyBot);
  });
  it("el texto al pie de la foto se atiende: póliza de Colsanitas queda fuera de alcance", () => {
    const c = chat();
    c.di("quiero una cita");
    const r = c.foto("lo q sucede es q la asesora de la poliza q tengo con colsanitas me dio este contacto para poder agendar una cita de terapia fisica");
    expect(r).toContain(M.epsFueraDeAlcance);
    expect(c.sol.eps).toBe("OTRA");
    expect(c.acciones.some((a) => a.tipo === "encolar")).toBe(true);
  });
});

describe("datos y correcciones", () => {
  it("en la confirmación se corrige cualquier dato", () => {
    const c = chat();
    c.di("ortopedia, sos, nació el 15/03/1981, Laura Prueba Gómez 1000000020");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    expect(c.di("no")).toBe(M.g.queCorrijo);
    expect(c.di("la cédula es 1000000021")).toContain("1000000021");
    expect(c.di("el nombre es Laura Prueba Díaz")).toContain("Laura Prueba Díaz");
    expect(c.di("sí")).toContain("¿Cuál te sirve más?");
    const fin = c.di("martes");
    expect(fin).toContain("1000000021");
    expect(fin).toContain("Laura Prueba Díaz");
    expect(c.paso).toBe("FINAL");
  });
  it("«ya envié todo» mientras lee la última foto: al terminar confirma los datos", () => {
    const c = chat();
    c.di("hola");
    c.di("1");
    c.foto();
    expect(c.docs(["HISTORIA", "DESCONOCIDO"])).toContain(M.g.documentosRevisa);
    c.foto();
    expect(c.di("Ya envié todo")).toBe(M.g.leyendoEnviados);
    expect(c.docs(["HISTORIA", "DESCONOCIDO", "DESCONOCIDO"], { nombre: "Luz Prueba Guevara", documento: "1000000060" })).toContain("¿Es correcto?");
    expect(c.di("Entonces leíste o no?")).toContain(M.g.vasAsi);
    expect(c.di("Acaso no lo ves?")).toContain("¿Es correcto?");
  });
  it("escribe justo cuando termina la lectura: la confirmación no sale dos veces", () => {
    const c = chat();
    c.di("hola");
    c.di("1");
    c.foto();
    c.leidos(["ORDEN", "HISTORIA"], { nombre: "Luz Prueba Guevara", documento: "1000000060", eps: "SALUD_TOTAL" });
    expect(c.di("Hola")).toContain("¿Es correcto?");
    expect(c.docs(["ORDEN", "HISTORIA"])).toBe("");
    expect(c.di("sí")).toContain("¿Qué servicio necesita");
  });
  it("«se ve en la foto»: explica que no pudo leerlo y lo pide escrito", () => {
    const c = chat();
    c.di("hola");
    c.di("1");
    c.foto();
    c.docs(["PLAN"]);
    c.di("1");
    c.di("sos");
    const r = c.di("Se ve en la foto");
    expect(r).toContain(M.g.noLoLeo);
    expect(r).not.toContain(M.g.noEntiendo);
    for (const frase of ["Imbécil en el plan de tratamiento dice", "Léelo, está el nombre y la cédula"]) {
      expect(REFIERE_FOTO.test(normalizar(frase))).toBe(true);
    }
  });
  it("«No» cuando pide nombre y cédula: explica que los necesita", () => {
    const c = chat();
    c.di("hola");
    c.di("2");
    c.foto();
    c.docs(["PLAN"]);
    c.di("1");
    c.di("sos");
    let r = c.di("hace 3 días");
    if (!r.includes("cédula")) r = c.di("1"); // con horarios cargados, antes pregunta la franja
    expect(r).toContain("cédula");
    const no = c.di("No");
    expect(no).toContain(M.g.datosNecesarios);
    expect(no).not.toContain(M.g.noEntiendo);
  });
  it("«quiero sacar otra» o «Neuva» abren una solicitud nueva", () => {
    expect(ES_NUEVA.test(normalizar("Listo gracias quiero sacar otra"))).toBe(true);
    expect(ES_NUEVA.test("neuva")).toBe(true);
    expect(ES_NUEVA.test("otra cita para mi hija")).toBe(false);
    expect(ES_NUEVA.test("nueva eps")).toBe(false);
  });
  it("fecha de nacimiento leída por el OCR: se confirma y no se pregunta", () => {
    const c = chat();
    c.di("cita de ortopedia");
    c.foto();
    const r = c.docs(["ORDEN", "HISTORIA"], { nombre: "Laura Prueba Gómez", documento: "1000000020", eps: "SOS", fecha_nacimiento: "1981-03-15" });
    expect(r).toContain("Fecha de nacimiento: 15/03/1981");
    const sig = c.di("sí");
    expect(sig).not.toContain(M.g.fechaNacimiento);
    expect(sig).toContain("Martes, de 7:00 a. m. a 12:00 p. m.");
  });
  it("«Sí, pero ¿de qué es la cita?»: confirma y pregunta el servicio que no encontró", () => {
    const c = chat();
    c.di("hola");
    c.foto();
    const r = c.docs(["HISTORIA", "DESCONOCIDO"], { nombre: "Luz Prueba Guevara", documento: "1000000060", eps: "SALUD_TOTAL" });
    expect(r).toContain(M.g.documentosRevisa);
    const v = c.di("Listo");
    expect(v).toContain("Servicio: no lo encontré");
    expect(c.di("Si, pero de qué es la cita?")).toContain("¿Qué servicio necesita");
  });
  it("«corrige el nombre» sin el valor: pregunta el nombre correcto (también ya registrada)", () => {
    const c = chat();
    c.di("cita de fonoaudiología, salud total");
    c.foto();
    expect(c.docs(["ORDEN", "HISTORIA"], { nombre: "Con Ulta Externa No", documento: "1000000053" })).toContain("Con Ulta Externa No");
    for (const x of ["Corrige el nombre", "Paciente", "El nombre del paciente"]) {
      expect(c.di(x), x).toBe(M.g.corregirCampo.nombre);
    }
    const r = c.di("Laura Prueba Díaz");
    expect(r).toContain("Laura Prueba Díaz");
    expect(r).toContain("¿Es correcto?");
    expect(c.di("la cédula está mala")).toBe(M.g.corregirCampo.documento);
    expect(c.di("1000000054")).toContain("1000000054");
    expect(c.di("sí")).toContain(M.g.fechaNacimiento);
    c.di("15-03-1986");
    expect(c.di("cualquiera")).toContain("Así quedó tu solicitud");
    expect(c.paso).toBe("FINAL");
    expect(c.di("El nombre está malo")).toBe(M.g.corregirCampo.nombre);
    expect(c.di("Laura Prueba Mesa")).toBe(M.datoCorregido);
    expect(c.sol.nombre).toBe("Laura Prueba Mesa");
    expect(c.alertas()).toContain("DATO_CORREGIDO");
  });
  it("dos documentos: pregunta cuál; la mamá da primero el suyo y luego el del hijo", () => {
    const c = chat();
    c.di("fonoaudiología primera vez");
    expect(c.di("mi cédula es 1000000030 y la TI 1100000031")).toContain(M.documentoAmbiguo);
    c.di("mi cédula es 1000000103");
    c.di("La cita es para mi hijo Samuel Prueba Ortiz, TI 1100000104");
    expect(c.sol).toMatchObject({ documento: "1100000104", nombre: "Samuel Prueba Ortiz" });
  });
  it("nombre por partes cuando se está pidiendo", () => {
    const c = chat();
    c.di("fisioterapia primera vez, salud total");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    c.di("cualquiera");
    expect(c.di("Juan")).toContain(M.g.faltanApellidos("Juan"));
    c.di("Prueba Gómez");
    expect(c.sol.nombre).toBe("Juan Prueba Gómez");
  });
  it("horario que no se atiende: lo dice y vuelve a ofrecer", () => {
    const c = chat();
    c.di("ortopedia, sos, fecha de nacimiento 15/03/1981");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    expect(c.di("el lunes")).toContain("En ese horario no se atiende");
    expect(c.sol.preferencia_horario).toBeUndefined();
  });
});

describe("intenciones", () => {
  const t = normalizar;
  it.each([
    ["¿Cuáles son los horarios?", "HORARIOS"], ["a qué hora atienden", "HORARIOS"], ["¿Qué necesito para la cita?", "REQUISITOS"],
    ["¿cuándo me llaman?", "ESTADO"], ["Y entonces?", "ESTADO"], ["quiero continuar mis terapias", "TERAPIA"], ["Quiero agendar una cita", "CITA"],
    ["quiero reprogramar", "CAMBIO"], ["Laura Prueba Gómez", null],
  ])("«%s» → %s", (x, esperado) => expect(detectarIntencion(t(x))).toBe(esperado));
  it("servicio, EPS, edad y horario", () => {
    expect(detectarFamilia(t("consulta con el fisiatra"))).toBe("FISIATRIA");
    expect(detectarFamilia(t("ortopedia y fisiatría"))).toBeNull();
    expect(detectarEps(t("S.O.S."))).toBe("SOS");
    expect(detectarEps(t("Comfandi"))).toBe("SOS");
    expect(detectarEps(t("antes tenía Salud Total"))).toBeNull();
    expect(detectarEdad(t("tiene 8 años"), false)).toBe(8);
    expect(detectarFechaNacimiento("nació el 15/03/1981", AHORA, false)).toBe("1981-03-15");
    expect(detectarFechaNacimiento("15/03/1981", AHORA, false)).toBeNull(); // sin «nació» puede ser otra fecha
    expect(detectarFechaNacimiento("15-3-81", AHORA, true)).toBe("1981-03-15");
    expect(detectarFechaNacimiento("2 de mayo del 2014", AHORA, true)).toBe("2014-05-02");
    expect(detectarFechaNacimiento("31/02/1990", AHORA, true)).toBeNull();
    expect(detectarFechaNacimiento("01/01/2030", AHORA, true)).toBeNull();
    expect(detectarFechaNacimiento("45", AHORA, true)).toBeNull();
    expect(edadEn("1981-03-15", AHORA)).toBe(45);
    expect(edadEn("1981-12-01", AHORA)).toBe(44);
    expect(detectarEdad(t("hace 2 meses"), true)).toBeNull();
    expect(detectarEdad("45", false)).toBeNull();
    const orto = CATALOGO_PRUEBA.servicios.find((s) => s.codigo === "ORTOPEDIA")!;
    expect(detectarPreferencia(t("el martes en la mañana"), CATALOGO_PRUEBA, orto, 40)).toEqual({ texto: "Martes en la mañana", disponible: true });
    expect(detectarPreferencia(t("martes en la tarde"), CATALOGO_PRUEBA, orto, 40)?.disponible).toBe(false);
  });
});

describe("mensajes parecidos a las pruebas reales", () => {
  const esperandoDocs = () => { const c = chat(); c.di("quiero una cita"); c.foto(); return c; };
  const verificando = () => {
    const c = chat();
    c.di("quiero una cita");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"], { documento: "1000000093", nombre: "Ana Prueba Uno", eps: "SOS", servicio_texto: "Terapia fisica integral" });
    return c;
  };
  it("saludos y cortesías nunca reciben «no te entendí»", () => {
    for (const m of ["buenas tardes señorita", "hola, cómo está?", "Dios le pague", "muy amable", "perdón", "disculpe"]) {
      expect(esperandoDocs().di(m)).not.toContain(M.g.noEntiendo);
      expect(verificando().di(m)).not.toContain(M.g.noEntiendo);
    }
  });
  it("pedidos de una persona o de una llamada avisan al equipo, sin tomar el teléfono como cédula", () => {
    for (const m of ["una persona por favor", "quiero hablar con la secretaria", "me pueden llamar?", "quiero que me llamen al 3001234567"]) {
      const c = verificando();
      expect(c.di(m)).toContain(M.persona);
      expect(c.alertas()).toContain("SOLICITA_PERSONA");
      expect(c.sol.documento).toBe("1000000093");
    }
  });
  it("quejas: se disculpa, avisa al equipo y no lo toma como corrección del servicio", () => {
    for (const m of ["nadie me responde", "llevo días esperando y nada", "pésimo servicio"]) {
      const c = verificando();
      const r = c.di(m);
      expect(r).toContain(M.g.queja);
      expect(r).not.toContain(M.g.corregirCampo.servicio);
      expect(c.alertas()).toContain("QUEJA_PACIENTE");
    }
  });
  it("preguntas de trámite, ubicación y costo se responden y se sigue con el paso pendiente", () => {
    expect(esperandoDocs().di("primero hay que pedir cita general?")).toContain(M.g.proceso);
    expect(esperandoDocs().di("cómo es el proceso?")).toContain(M.g.proceso);
    expect(esperandoDocs().di("dónde quedan?")).toContain(M.g.ubicacion);
    const r = verificando().di("cuánto cuesta la consulta particular?");
    expect(r).toContain(M.g.costo);
    expect(r).toContain("1000000093"); // y vuelve a mostrar los datos para confirmar
  });
  it("no entiende: explica el paso en lugar de «no te entendí»; «no entiendo» no es un «no»", () => {
    for (const m of ["no entiendo", "qué?", "ayuda"]) {
      const r = verificando().di(m);
      expect(r).toContain(M.g.ayuda);
      expect(r).not.toContain(M.g.queCorrijo);
    }
  });
  it("otras entidades: particular, ARL y SOAT quedan fuera de alcance", () => {
    for (const m of ["es particular", "es por ARL positiva", "es por SOAT", "tengo medicina prepagada colmedica"]) {
      expect(esperandoDocs().di(m)).toContain(M.epsFueraDeAlcance);
    }
  });
  it("documentos: entiende cuál falta y «ahorita se las envío» en cualquier paso", () => {
    expect(esperandoDocs().di("tengo la orden pero no la historia")).toBe(M.faltaHistoria);
    expect(verificando().di("no tengo orden")).not.toContain(M.g.queCorrijo);
    expect(verificando().di("ahorita se las envío")).toBe(M.g.espero);
    expect(verificando().di("les mando mañana")).not.toContain("Anotado: cualquier día");
  });
  it("«ya tengo la cita», «atienden sábados?» y «para mañana»", () => {
    const c = verificando();
    expect(c.di("ya tengo la cita")).toBe(M.g.yaTieneCita);
    expect(c.alertas()).toContain("PACIENTE_YA_TIENE_CITA");
    expect(verificando().di("atienden sábados?")).toContain("se atiende así");
    expect(esperandoDocs().di("quiero cita para mañana")).toContain(M.g.sinInmediata);
  });
});
