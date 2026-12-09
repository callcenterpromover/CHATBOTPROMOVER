// Textos del bot (documento 03; flujo por tipo: docs/superpowers/specs/2026-11-24-flujo-conversacion-bot.md).
// Los marcados como PRELIMINAR deben aprobarse por PROMOVER (área jurídica / protección de datos)
// antes de usarse con pacientes reales: no se reescriben sin esa aprobación.

export const M = {
  // --- Flujo corto (2026-11-24): un solo saludo pide todo. ---
  // PRELIMINAR: la aceptación por continuar la conversación (Ley 1581 de 2012) requiere aprobación jurídica.
  saludo:
    "Hola, te comunicas con PROMOVER Cali. 👋 Te ayudo a solicitar tu cita.\n\n" +
    "Al continuar esta conversación aceptas el tratamiento de tus datos personales y de salud según la Ley 1581 de 2012. " +
    "Por este chat no se confirman citas: el equipo revisa tu solicitud y te contacta.",
  leyendo: "Estamos revisando los documentos que enviaste. Si falta algo, te escribimos.",
  solicitudCompleta:
    "Tu solicitud está completa y el equipo la está revisando. Te contactamos para asignar la cita. " +
    "Si necesitas una solicitud distinta (otra orden), escribe *NUEVA*.",

  bienvenida:
    "Hola, te escribe el equipo de PROMOVER S.A.S. 👋\n" +
    "Por aquí recibimos las solicitudes de cita. Revisamos cada una y te contactamos para asignarla, así que la cita no queda confirmada en este chat.\n" +
    "Por favor no envíes audios ni llames a este número.",

  // PRELIMINAR: texto de autorización (Ley 1581 de 2012). Requiere aprobación jurídica.
  consentimiento:
    "Para preparar tu solicitud necesitamos tratar datos personales y de salud del paciente " +
    "(documento, nombre, EPS, orden médica e historia clínica), con apoyo de proveedores tecnológicos. " +
    "Los usamos solo para gestionar esta solicitud y los eliminamos cuando termina la gestión.\n\n" +
    "¿Autorizas este tratamiento? Responde *SÍ* o *NO*.",

  consentimientoAceptado: "Gracias. Te voy haciendo las preguntas una por una.",
  consentimientoRechazado:
    "Está bien. Sin tu autorización no podemos registrar la solicitud. Si cambias de opinión, escríbenos cuando quieras.",
  consentimientoAntesDeDocumentos:
    "Antes de recibir documentos necesitamos tu autorización para tratar los datos. Responde *SÍ* o *NO*.",

  documento: "¿Cuál es el número de documento del paciente? Escríbelo sin puntos ni comas.",
  documentoInvalido:
    "Escribe el número solo con números (o letras y números si es pasaporte), sin puntos ni comas.",
  confirmarDocumento: (doc: string) => `¿El número de documento es *${doc}*? Responde *SÍ* o *NO*.`,

  nombre: "¿Cuál es el nombre completo del paciente? Con nombres y apellidos.",
  nombreInvalido: "Necesitamos nombres y apellidos. Escríbelo de nuevo, por favor.",

  eps:
    "¿De qué EPS es el paciente? Responde con el número:\n1. Salud Total\n2. SOS (Servicio Occidental de Salud)\n3. Otra",
  epsOtraPregunta: "¿Cuál es la EPS del paciente?",
  epsFueraDeAlcance:
    "Gracias. Por este canal solo atendemos pacientes de Salud Total y SOS. Dejamos registrada tu solicitud y alguien del equipo la revisará para decirte si podemos atenderte.",

  servicio: "Escribe el servicio tal como aparece en la orden médica (por ejemplo: «Terapia física integral»).",
  servicioInvalido: "Escribe el servicio que aparece en la orden, en una sola línea.",
  servicioMenu: (opciones: string[]) =>
    "¿Qué servicio necesita el paciente? Responde con el número:\n" +
    opciones.map((o, i) => `${i + 1}. ${o}`).join("\n"),
  opcionEspecialistas: "Especialistas (fisiatría, ortopedia, equipo interdisciplinario, infiltraciones)",
  especialistaMenu: (opciones: string[]) =>
    "¿Con cuál especialista es la cita? Responde con el número:\n" +
    opciones.map((o, i) => `${i + 1}. ${o}`).join("\n") +
    "\n0. Volver al menú anterior",
  opcionInvalida: "Responde solo con el número de una de las opciones.",
  menorEspecialista: (edadMinima: number) =>
    `En PROMOVER los especialistas no atienden a menores de ${edadMinima} años, aunque tengan OPS. ` +
    "Acude a tu EPS para que te remitan a otra IPS que sí pueda atenderte.\n" +
    "Si necesitas otro servicio, elige una opción del menú.",

  edad: "¿Qué edad tiene el paciente? Escribe solo el número.",
  edadInvalida: "Escribe la edad solo con números, por ejemplo: 45.",

  orden:
    "Envíanos una foto de la *orden médica* (o el PDF). Que se vea completa, con los bordes y buena luz.\n" +
    "Si no la tienes, escribe *NO TENGO*.",
  ordenRecibida: "Recibimos la orden.",
  faltaOrden:
    "Sin la orden médica no podemos continuar. Pídela en tu EPS y, cuando la tengas, envíanos la foto por este mismo chat: queda en tu solicitud.",

  historia:
    "Ahora envía la *historia clínica completa*, una foto por página (o el PDF). Cuando termines, escribe *LISTO*.\n" +
    "Si no la tienes, escribe *NO TENGO*.",
  paginaRecibida: (n: number) =>
    `Llevamos ${n === 1 ? "1 página" : `${n} páginas`}. Si hay más, envíalas; cuando termines escribe *LISTO*.`,
  historiaSinPaginas: "Todavía no nos llega la historia clínica. Envía la foto de cada página o el PDF.",
  historiaIncompleta:
    "Parece que faltan páginas de la historia clínica (el documento dice «Página X de Y»). Si las tienes, envíalas; si no, el equipo lo revisa.",
  faltaHistoria:
    "Necesitamos la historia clínica para revisar el caso. Puedes pedirla en tu EPS y enviarla por aquí cuando la tengas; mientras tanto la solicitud queda pendiente.",

  ops:
    "Para este servicio SOS pide la *OPS* (autorización de servicios). Envía la foto o el PDF.\n" +
    "Si todavía no la tienes, escribe *NO TENGO*.",
  opsRecibida: "Recibimos la OPS.",
  faltaOps:
    "La OPS la entrega SOS. Cuando la tengas, envíala por este chat; mientras tanto la solicitud queda pendiente.",

  ultimaAsistencia:
    "¿Cuándo fue la última terapia del paciente? Escribe la fecha (por ejemplo: 15/11) o cuántos días han pasado (por ejemplo: hace 5 días).",
  ultimaAsistenciaInvalida:
    "No entendí la fecha. Escríbela así: 15/11, o cuántos días han pasado, por ejemplo: hace 5 días. Si no la recuerdas, escribe *NO RECUERDO*.",
  continuidadVencida: (dias: number) =>
    `Han pasado ${dias} días desde la última terapia. Cuando son más de 20 días sin asistir hay que renovar el proceso: ` +
    "pide una cita con medicina general en tu EPS para que te renueven la orden y los documentos. Cuando los tengas, escríbenos y empezamos de nuevo.",

  plan: "Envíanos una foto del *plan de tratamiento* que te dieron en las terapias. Si no lo tienes, escribe *NO TENGO*.",
  planRecibido: "Recibimos el plan de tratamiento.",
  faltaPlan:
    "Para continuar las terapias necesitamos el plan de tratamiento. Pídelo a tu terapeuta en PROMOVER y envíalo por aquí; mientras tanto la solicitud queda pendiente.",

  preferencia:
    "¿Tienes alguna preferencia de día u horario? La tenemos en cuenta, pero no es una reserva. Escríbela o responde *NO*.",
  preferenciaOpciones: (servicio: string, duracion: number, opciones: string[]) =>
    `*${servicio}* dura unos ${duracion} minutos y se atiende en estos horarios. ` +
    "¿Cuál te sirve más? La tenemos en cuenta, pero no es una reserva: el equipo revisa la disponibilidad y te contacta.\n" +
    opciones.map((o, i) => `${i + 1}. ${o}`).join("\n") +
    `\n${opciones.length + 1}. Cualquier horario`,

  // PRELIMINAR: el uso de estos factores como filtro requiere política aprobada (documento 07).
  factores:
    "Para organizar la atención, ¿aplica alguna de estas situaciones al paciente? Responde con los números separados por coma, o *NINGUNA*:\n" +
    "1. Vive fuera de Cali\n2. Tiene movilidad reducida\n3. Está en embarazo",
  factoresInvalidos: "Responde con los números (por ejemplo: 1, 3) o escribe *NINGUNA*.",

  recibida:
    "Listo, quedó registrada. Alguien del equipo de PROMOVER revisa los documentos y te contacta para asignar la cita o pedirte algo que falte. " +
    "Mientras tanto, la cita no está confirmada.",
  yaRegistrada:
    "Tu solicitud ya está registrada y la estamos revisando; la cita todavía no está confirmada.\n" +
    "Si te falta enviar un documento, mándalo por aquí. Para una solicitud distinta (otra orden u otro diagnóstico), escribe *NUEVA*.",
  documentoAgregado: "Recibimos el documento y lo agregamos a tu solicitud.",
  documentosDespues: "Primero necesitamos unos datos; los documentos te los pedimos en un momento.",

  audio:
    "Por favor escribe la información por este chat. Aquí no podemos atender audios ni llamadas.",
  noSoportado: "Por este canal solo recibimos texto, fotos y archivos PDF.",

  persona: "Listo, le avisamos al equipo que quieres hablar con una persona y te contactarán. Mientras tanto puedes seguir con la solicitud.",
  cancelada: "Entendido, no seguimos con la solicitud. Si cambias de opinión, escríbenos.",
  nuevaEnCurso:
    "Todavía estamos recibiendo tu solicitud actual: envía lo que falta por aquí. Cuando esté completa puedes escribir *NUEVA* para registrar otra. " +
    "Si prefieres empezar de cero, escribe *CANCELAR* y luego vuelve a escribirnos.",
  sinPlan:
    "Si no tienes el plan de tratamiento, envía la orden médica y la historia clínica en su lugar.",
  documentoExtra:
    "Recibimos el documento y lo agregamos a tu solicitud. Si es para una cita distinta (otra orden), escribe *NUEVA*.",
  cambioCita:
    "Para cancelar o cambiar una cita que ya tienes asignada, le avisamos al equipo y te contactarán por aquí.",
  otroPaciente:
    "Primero terminamos la solicitud actual. Cuando esté completa, escribe *NUEVA* y nos envías los datos y documentos de la otra persona.",
  datoCorregido: "Listo, actualizamos el dato.",
  documentoAmbiguo:
    "Vemos más de un número de documento. ¿Cuál es el del paciente (quien va a la cita)? Escríbelo solo, sin puntos.",

  // Avisos después de leer un documento (los envía el sistema cuando el worker termina).
  reenvioIlegible:
    "No logramos leer bien el documento. Envía una foto nueva, con buena luz, enfocada y con todos los bordes. Si tiene varias páginas, envíalas todas.",
  reenvioNoProcesable:
    "No pudimos abrir uno de los archivos. Envíalo de nuevo como foto (JPG o PNG) o como PDF sin contraseña.",

  // --- Conversación guiada (2026-12-02). BORRADOR: textos pendientes de revisión de PROMOVER. ---
  g: {
    menu:
      "¿En qué te ayudo? Responde con el número o escríbelo:\n1. Pedir una cita nueva\n2. Continuar mis terapias\n" +
      "3. Conocer los horarios\n4. Cambiar o cancelar una cita\n5. Hablar con una persona",
    claro: (servicio: string) => `Claro, te ayudo con ${servicio.charAt(0).toLowerCase() + servicio.slice(1)}.`,
    servicio: (opciones: string[]) =>
      "¿Qué servicio necesita el paciente? Responde con el número o escríbelo como aparece en la orden:\n" +
      opciones.map((o, i) => `${i + 1}. ${o}`).join("\n"),
    modo: (servicio: string) =>
      `Para ${servicio.charAt(0).toLowerCase() + servicio.slice(1)}, ¿es la primera vez o ya vienes en terapias con nosotros?\n1. Es la primera vez\n2. Ya estoy en terapias`,
    pedirDatos: (lista: string) => `¿Me escribes ${lista} del paciente?`,
    faltanApellidos: (nombre: string) => `Gracias, ${nombre}. Me faltan los apellidos.`,
    pedirDocumentos:
      "Ahora envíame por aquí la foto o el PDF de la *orden médica* y de la *historia clínica completa*. Que se vean completas y con buena luz.",
    pedirDocumentosPrimero:
      "Para empezar, envíame por aquí la foto o el PDF de la *orden médica* y de la *historia clínica completa*. " +
      "Si ya estás en terapias con nosotros, basta el *plan de tratamiento*. Yo leo los datos y te los confirmo.",
    anotadoDocs: "Anotado. Quedo atento a los documentos: envíalos por aquí en foto o PDF.",
    leyendoEnviados: "Gracias. Estoy leyendo los documentos que enviaste; en un momento te confirmo los datos.",
    verificar: (lineas: string) => `Estos son los datos del paciente que tengo:\n${lineas}\n\n¿Es correcto? Responde *SÍ* o dime qué corrijo.`,
    nadaLeido: "No pude leer los datos del paciente en los documentos; te los pregunto.",
    registradaAsi: (lineas: string, ilegible: boolean) =>
      `Así quedó tu solicitud:\n${lineas}\n\n` +
      (ilegible
        ? "¡Listo! Quedó registrada. Si aún no reenviaste la foto que no se pudo leer, mándala por aquí. El equipo te contacta para asignar la cita; todavía no está confirmada."
        : "¡Listo! Quedó registrada. El equipo revisa los documentos y te contacta por aquí para asignar la cita. Todavía no está confirmada."),
    pedirPlan: "Ahora envíame la foto o el PDF del *plan de tratamiento* que te dieron en las terapias.",
    falta: (que: string) => `Falta ${que}. Envíala por aquí en foto o PDF.`,
    documentosRevisa:
      "Recibí documentos que el equipo debe revisar. Si te falta enviar la orden o la historia clínica, mándalas; si ya enviaste todo, escribe *LISTO*.",
    documentoGuardado:
      "Ya tengo el documento que enviaste. Envíame también los que falten (orden médica e historia clínica, o el plan de tratamiento si ya estás en terapias) " +
      "y escribe *LISTO* cuando termines: los leo y te confirmo los datos.",
    espero: "Perfecto, quedo pendiente de tus documentos.",
    recibi: (lista: string) => `Recibí ${lista}.`,
    recibiOtro: "Recibí tu documento.",
    unaNoSeLee: "Una de las fotos no se puede leer. Si no la has reenviado, envíala de nuevo con buena luz y enfocada.",
    confirmar: (lineas: string) => `Esto es lo que tengo:\n${lineas}\n\n¿Está correcto? Responde *SÍ* o dime qué corrijo.`,
    fechaNacimiento: "¿Cuál es la fecha de nacimiento del paciente? Escríbela así: 15/03/1980.",
    corregirCampo: {
      nacimiento: "¿Cuál es la fecha de nacimiento correcta del paciente? Escríbela así: 15/03/1980.",
      nombre: "¿Cuál es el nombre completo correcto del paciente?",
      documento: "¿Cuál es el número de documento correcto del paciente?",
      eps: "¿Cuál es la EPS correcta del paciente? Escribe Salud Total o SOS.",
      servicio: "¿Cuál es el servicio correcto? Escríbelo como aparece en la orden.",
    },
    queCorrijo: "¿Qué dato corrijo? Escríbelo con el valor correcto, por ejemplo: «la cédula es 1000000020» o «la EPS es SOS».",
    preferenciaAnotada: (p: string) => `Anotado: ${p.charAt(0).toLowerCase() + p.slice(1)}.`,
    horarioNoDisponible: (servicio: string) => `En ese horario no se atiende ${servicio}.`,
    horariosDeQue: "Con gusto te digo los horarios.",
    queja: "Lamento la demora y la molestia. Le avisé al equipo para que revise tu caso lo antes posible.",
    ayuda:
      "Te explico: recojo los datos y documentos para que el equipo te asigne la cita. Responde a lo que te pregunto abajo; si prefieres hablar con una persona, escribe *ASESOR*.",
    proceso:
      "Así funciona:\n1. Me envías la foto o PDF de la *orden médica* y la *historia clínica* (o el *plan de tratamiento* si ya estás en terapias).\n" +
      "2. Te confirmo los datos que leo.\n3. El equipo revisa tu solicitud y te contacta por aquí para asignar la cita.\n" +
      "Si todavía no tienes la orden médica, pídela primero en tu EPS.",
    yaTieneCita:
      "¡Qué bien! Si ya tienes la cita asignada, no necesitas hacer nada más por aquí. Si necesitas cambiarla o cancelarla, escríbelo y le aviso al equipo.",
    ubicacion:
      "Estamos en la *Calle 5A No. 40-60, barrio Tequendama*, en Cali. Cuando te asignemos la cita, llega 15 minutos antes.",
    costo:
      "Por este chat no damos valores. Atendemos pacientes de Salud Total y SOS con orden médica; si es particular o por otra entidad, escribe *ASESOR* y una persona te informa.",
    sinInmediata: "Por este chat no se reservan citas para un día exacto: el equipo revisa la disponibilidad y te contacta lo antes posible.",
    sinDocumentos:
      "Sin la orden médica no puedo registrar la solicitud. Si no la tienes, pídela en tu EPS y envíala por aquí cuando la tengas.",
    soyBot:
      "Soy el asistente virtual de PROMOVER Cali: respondo de forma automática y paso tu solicitud al equipo. Si prefieres hablar con una persona, escribe *ASESOR*.",
    personaYaAvisada: "Ya le avisamos al equipo y una persona te contactará pronto.",
    canceladaPorTiempo: "Tu solicitud anterior se canceló porque pasó más de un día sin respuesta. Empecemos de nuevo.",
    servicioNoEnLista:
      "Ese servicio no está en la lista de horarios. No te preocupes: el equipo revisa tu orden y te dice el horario cuando te contacte.",
    otroPaciente: (quien: string) =>
      `¿Empezamos una solicitud para el otro paciente? La solicitud ${quien || "actual"} queda guardada y el equipo la revisa.\n\n` +
      "Escribe *NUEVA* para empezar la del otro paciente o *SEGUIR* para terminar la actual.",
    recibiendo: "Recibí tus documentos. Los estoy leyendo; en un momento te confirmo los datos.",
    recibiendoSinLector:
      "Recibí tus documentos. En este momento no puedo leerlos automáticamente: el equipo los revisa y te contacta.",
    horarios: (lista: { nombre: string; horarios: string[] }[]) =>
      lista.map((x) => `*${x.nombre}* se atiende así:\n${x.horarios.map((h) => `• ${h}`).join("\n")}`).join("\n\n") +
      "\nSon los horarios de atención; el equipo revisa la disponibilidad y asigna la cita.",
    sinHorarios: (servicio: string) => `Los horarios de ${servicio.charAt(0).toLowerCase() + servicio.slice(1)} los confirma el equipo cuando te contacte.`,
    oferta: "¿Quieres solicitar esta cita? Responde *SÍ* o *NO*.",
    sinProblema: "Está bien. Si necesitas algo más, escríbeme.",
    requisitos:
      "Para una *cita nueva* necesito: cédula y nombre completo del paciente, su EPS, la orden médica y la historia clínica completa.\n" +
      "Para *continuar terapias*: los mismos datos, la fecha de la última terapia y el plan de tratamiento.",
    estadoSinSolicitud:
      "Por este chat no veo las citas ya asignadas: el equipo te contacta por aquí. Si quieres que una persona lo revise, escribe *ASESOR*.",
    vasAsi: "Tu solicitud está en proceso. Para seguir:",
    menorEspecialista: (edad: number) =>
      `En PROMOVER los especialistas no atienden a menores de ${edad} años, aunque tengan OPS. Acude a tu EPS para que te remitan a otra IPS. Si necesitas otro servicio, dime cuál.`,
    especialistaRevisa: (servicio: string) => `Por este canal ${servicio} se programa para pacientes de SOS. Dejo tu solicitud para que el equipo la revise y te diga si te podemos atender.`,
    cierreOtraEps: "Listo, ya tengo tus datos. Alguien del equipo revisa tu caso y te contacta por aquí.",
    cambioListo: "Gracias, ya tengo los datos. El equipo te escribe por este chat para cambiar o cancelar la cita.",
    noEntiendo: "Disculpa, no te entendí.",
    datosNecesarios: "Necesito esos datos para registrar la solicitud. Si prefieres hablar con una persona, escribe *ASESOR*.",
    noLoLeo: "No logré leer ese dato en las fotos (si está escrito a mano, no lo puedo leer). ¿Me lo escribes por aquí, por favor?",
    noEntiendoPersona: "Disculpa, sigo sin entenderte. Si prefieres hablar con una persona, escribe *ASESOR*.",
    registrada:
      "¡Listo! Tu solicitud quedó registrada. El equipo revisa los documentos y te contacta por aquí para asignar la cita. Todavía no está confirmada.",
    registradaConIlegible:
      "¡Listo! Tu solicitud quedó registrada. Si aún no reenviaste la foto que no se pudo leer, mándala por aquí. El equipo te contacta para asignar la cita; todavía no está confirmada.",
  },
} as const;
