// Conversación guiada: diálogos completos con el catálogo de prueba. Datos ficticios.
import { describe, expect, it } from "vitest";
import { CATALOGO_PRUEBA } from "../horarios.prueba";
import { despuesDeDocumentos } from "./guiado";
import { detectarEdad, detectarEps, detectarFamilia, detectarIntencion, detectarPreferencia } from "./intencion";
import { M } from "./mensajes";
import { ESTADO_INICIAL, procesar, type Accion, type Entrada, type Estado, type SolicitudContexto } from "./motor";
import type { DocumentoRecibido } from "./recoleccion";
import { normalizar } from "./texto";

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
  return {
    di: (t: string) => enviar({ tipo: "texto", texto: t }),
    foto: () => enviar({ tipo: "media", mediaId: "m" }),
    audio: () => enviar({ tipo: "audio" }),
    docs: (tipos: string[]) => {
      documentos = tipos.map((x) => ({ tipo_documento: x === "BORROSA" ? "DESCONOCIDO" : x, estado: x === "BORROSA" ? "REENVIO_REQUERIDO" : x === "PENDIENTE" ? "PENDIENTE" : "COMPLETADO" }));
      return aplicar(despuesDeDocumentos(estado, ctx()));
    },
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
    expect(c.di("Quiero agendar una cita de ortopedia")).toContain(M.eps);
    expect(c.di("sos")).toBe(M.edad);
    expect(c.di("45")).toContain("Martes, de 7:00 a. m. a 12:00 p. m.");
    expect(c.di("el martes")).toContain("cédula y el nombre completo");
    expect(c.di("Laura Prueba Gómez 1000000020")).toBe(M.g.pedirDocumentos);
    c.foto();
    const r = c.docs(["ORDEN", "HISTORIA"]);
    for (const x of ["Recibí la orden médica y la historia clínica", "Laura Prueba Gómez", "1000000020", "SOS", "Ortopedia", "Martes", "¿Está correcto?"]) expect(r).toContain(x);
    expect(c.di("sí")).toBe(M.g.registrada);
    expect(c.paso).toBe("FINAL");
    expect(c.sol).toMatchObject({ documento: "1000000020", nombre: "Laura Prueba Gómez", eps: "SOS", servicio_cita_id: 6, edad: 45, preferencia_horario: "Martes" });
  });

  it("lo que el paciente ya dijo no se vuelve a preguntar", () => {
    const c = chat();
    const r = c.di("Buenas, soy Ana Prueba Lugo cc 1000000030, tengo SOS y necesito valoración de fisioterapia");
    expect(r).toContain(M.saludo);
    expect(r).toContain("Lunes y miércoles a viernes, de 7:00 a 11:15 a. m.");
    expect(c.creada).toBe(false); // todavía no ha seguido después del aviso
    expect(c.di("1")).toBe(M.g.pedirDocumentos);
    expect(c.sol).toMatchObject({ documento: "1000000030", nombre: "Ana Prueba Lugo", eps: "SOS", servicio_cita_id: 3 });
  });

  it("continuidad: última terapia y plan; más de 20 días renueva con la EPS", () => {
    const c = chat();
    c.di("quiero continuar las terapias físicas, soy de salud total");
    c.di("ayer");
    expect(c.di("cualquiera")).toContain("cédula");
    expect(c.di("Mateo Prueba Ruiz 1000000021")).toBe(M.g.pedirPlan);
    c.foto();
    expect(c.docs(["PLAN"])).toContain("plan de tratamiento");
    expect(c.di("sí, todo bien")).toBe(M.g.registrada);

    const v = chat();
    v.di("quiero continuar las terapias físicas, soy de salud total");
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
    expect(c.di("sí")).toContain("primera vez");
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
    expect(c.di("¿Y entonces?")).toContain("¿Cuál te sirve más?");
    expect(c.di("Nunca responden")).toContain(M.g.vasAsi);
    expect(c.di("?")).toContain(M.g.vasAsi);
    expect(c.di("listo?")).toContain(M.g.vasAsi);
    expect(c.sol.nombre).toBeUndefined(); // una queja no es un nombre
    expect(chat().di("¿ya me asignaron la cita?")).toContain("no veo las citas ya asignadas");
  });

  it("después de registrada sigue respondiendo, y un «gracias» no recibe respuesta", () => {
    const c = chat();
    c.di("valoración de fisioterapia, salud total, Luis Prueba Ortiz 1000000034");
    c.di("cualquiera");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    c.di("ok");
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
    c.di("cualquiera");
    return c;
  };
  it("varias fotos: silencio mientras se leen y una sola respuesta al final", () => {
    const c = hastaDocs();
    expect(c.foto()).toBe("");
    expect(c.foto()).toBe("");
    expect(c.docs(["ORDEN", "PENDIENTE"])).toBe("");
    expect(c.docs(["ORDEN", "HISTORIA"])).toContain("¿Está correcto?");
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
    expect(d.di("listo")).toContain("¿Está correcto?");
  });
  it("si faltan otros datos, los sigue pidiendo", () => {
    const c = chat();
    c.di("hola");
    c.foto();
    expect(c.docs(["ORDEN"])).toContain("¿Qué servicio necesita");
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
    expect(c.di("Quiero ortopedia, soy de salud total")).toContain(M.g.especialistaRevisa("Ortopedia"));
    c.di("Pedro Prueba Ruiz 1000000031");
    expect(c.alertas()).toEqual(["ESPECIALISTA_OTRA_EPS"]);
  });
  it("menor de 16 con especialista: orienta a la EPS y ofrece otro servicio", () => {
    const c = chat();
    expect(c.di("ortopedia sos para mi hijo de 12 años")).toContain(M.g.menorEspecialista(16));
    expect(c.di("fonoaudiología")).toContain("primera vez");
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
      expect(c.di(x), x).toContain("EPS");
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
    c.di("cualquiera");
    expect(c.di("Disculpe, mi hija también necesita: Sara Prueba Mora TI 1100000092")).toBe(M.otroPaciente);
    expect(c.sol.documento).toBe("1000000091");
    expect(c.di("NUEVA")).toBe(M.nuevaEnCurso);
    expect(c.di("ya no quiero la cita")).toBe(M.cancelada);
    expect(c.alertas()).toEqual(["PACIENTE_DESISTE"]);
    expect(c.di("hola")).toContain(M.saludo);
  });
});

describe("datos y correcciones", () => {
  it("en la confirmación se corrige cualquier dato", () => {
    const c = chat();
    c.di("ortopedia, sos, 45 años, Laura Prueba Gómez 1000000020");
    c.di("martes");
    c.foto();
    c.docs(["ORDEN", "HISTORIA"]);
    expect(c.di("no")).toBe(M.g.queCorrijo);
    expect(c.di("la cédula es 1000000021")).toContain("1000000021");
    expect(c.di("la edad es 46 años")).toContain("46 años");
    expect(c.di("el nombre es Laura Prueba Díaz")).toContain("Laura Prueba Díaz");
    expect(c.di("sí")).toBe(M.g.registrada);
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
    c.di("cualquiera");
    expect(c.di("Juan")).toContain(M.g.faltanApellidos("Juan"));
    c.di("Prueba Gómez");
    expect(c.sol.nombre).toBe("Juan Prueba Gómez");
  });
  it("horario que no se atiende: lo dice y vuelve a ofrecer", () => {
    const c = chat();
    c.di("ortopedia, sos, 45 años");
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
    expect(detectarEdad(t("hace 2 meses"), true)).toBeNull();
    expect(detectarEdad("45", false)).toBeNull();
    const orto = CATALOGO_PRUEBA.servicios.find((s) => s.codigo === "ORTOPEDIA")!;
    expect(detectarPreferencia(t("el martes en la mañana"), CATALOGO_PRUEBA, orto, 40)).toEqual({ texto: "Martes en la mañana", disponible: true });
    expect(detectarPreferencia(t("martes en la tarde"), CATALOGO_PRUEBA, orto, 40)?.disponible).toBe(false);
  });
});
