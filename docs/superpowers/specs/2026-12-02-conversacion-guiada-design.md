# Conversación guiada del bot (reemplaza el flujo corto silencioso)

Fecha: 2026-12-02 · Estado: **aprobado y construido**

## Por qué

Al probar el chat, el usuario concluyó que la conversación «no avanza para ningún lado». El flujo corto
(2026-11-24) recoge en silencio y no responde preguntas. Se pide que el bot facilite el proceso, se sienta
natural, informe los horarios de cada cita, confirme los datos y entienda qué quiere cada persona.

## Objetivos

1. Todo mensaje con contenido recibe respuesta: qué entendió el bot y cuál es el siguiente paso.
2. Reconocer la intención: cita nueva, continuidad de terapias, horarios, requisitos, estado, cambio o
   cancelación de una cita, desistir, hablar con una persona.
3. Informar los horarios del servicio, leídos del panel Agendas (nunca escritos en el código).
4. Repetir los datos y pedir confirmación antes de cerrar la solicitud.

## No es objetivo

Agendar o confirmar citas (las asigna el equipo en Visoft), mostrar cupos libres, usar IA, dar consejo
clínico, manejar urgencias (decisión del usuario), responder precios o dirección (no hay texto aprobado).

## Fracasaría si

Promete una cita o un cupo, inventa un horario, o interroga al paciente por algo que ya dijo.

## Enfoques considerados

- **Reglas y menús (elegido por el usuario).** Sin costo adicional ni datos a otro proveedor; con frases
  que no entiende, ofrece opciones.
- **IA.** Entiende mejor el lenguaje libre; tiene costo, envía datos de salud a un tercero y puede errar.
- **Reactivar el flujo paso a paso anterior.** Descartado: pregunta todo en orden fijo, aunque el paciente
  ya lo haya escrito. Se reutilizan sus reglas (menú, franjas, edad mínima, continuidad).

## Cómo conversa

**Saludo.** Corto, con el aviso de datos (texto PRELIMINAR, se conserva tal cual) y la pregunta «¿En qué te
ayudo?»: 1 Cita nueva · 2 Continuar terapias · 3 Horarios · 4 Cambiar o cancelar una cita · 5 Hablar con una
persona. Si el primer mensaje ya dice la intención o trae datos, no pregunta: sigue desde ahí.

**Orden de lo que falta.** Servicio → EPS → edad (solo si el servicio separa niños y adultos o exige edad
mínima) → horarios y preferencia → cédula y nombre → documentos → confirmación. Pide una cosa a la vez y
salta lo que el paciente ya escribió o el OCR leyó.

**Ejemplo** (horarios tomados hoy de Agendas):

> **P:** Quiero una cita de ortopedia
> **B:** Claro, te ayudo con Ortopedia. ¿Cuál es la EPS del paciente? 1. Salud Total · 2. SOS · 3. Otra
> **P:** sos
> **B:** ¿Qué edad tiene el paciente?
> **P:** 45
> **B:** Ortopedia se atiende así: 1. Martes, de 7:00 a. m. a 12:00 p. m. · 2. Jueves, de 1:15 a 4:45 p. m. · 3. Cualquiera. ¿Cuál te sirve más? Es solo una preferencia: el equipo asigna la cita.
> **P:** el jueves
> **B:** Anotado, jueves en la tarde. ¿Cuál es el nombre completo y la cédula del paciente?
> **P:** Laura Prueba Gómez 1000000020
> **B:** Gracias. Ahora envíame la foto o PDF de la orden médica y la historia clínica completa.
> **P:** (fotos)
> **B:** Recibí la orden y la historia. Esto es lo que tengo: Laura Prueba Gómez · 1000000020 · SOS · Ortopedia · jueves en la tarde. ¿Está correcto? Responde SÍ o dime qué corrijo.
> **P:** sí
> **B:** Listo, tu solicitud quedó registrada. El equipo la revisa y te contacta. La cita aún no está confirmada.

**Preguntas en cualquier momento.** «¿Horarios?», «¿qué necesito?», «¿cómo va?», «¿y entonces?» se responden
y luego se retoma el paso pendiente. Horarios sin servicio: muestra el menú de servicios. Se pueden consultar
horarios y requisitos sin crear una solicitud.

**Documentos.** Las fotos seguidas reciben **una** respuesta cuando el OCR termina de leerlas: qué reconoció y
qué falta. Se sigue pidiendo orden + historia (o solo el plan en continuidad), como decidió el usuario.

**Continuidad.** Pregunta la última asistencia; si pasaron más de 20 días, explica que debe renovar la orden
con su EPS y crea la alerta, con la regla vigente.

**No entiende.** Primera vez: repite la pregunta con opciones. Segunda: ofrece hablar con una persona.

## Se conserva

Nada se guarda en una solicitud antes de la aceptación; EPS fuera de alcance, cambio de cita, otro familiar,
correcciones, NUEVA, asesor, desistir, cortesías sin respuesta, menores de 16 sin especialista, modo prueba,
OCR que llena datos vacíos. (El tope de 3 recordatorios se quitó: chocaba con responder siempre; el bot no escribe por iniciativa propia.) Las conversaciones abiertas en pasos viejos continúan.

## Decisiones mías, para corregir al revisar

1. Especialistas solo aparecen para SOS, como están en Agendas. A Salud Total le explica que el equipo lo
   revisa y crea una alerta; no le muestra horarios.
2. La OPS y los datos del acudiente no se piden (decisión del 2026-11-17).
3. Si no hay horarios cargados para un servicio, dice que el equipo los confirma; no inventa.
4. El bot tutea, usa el primer nombre solo si lo conoce y no usa emojis fuera del saludo.
5. Los textos nuevos son borradores y quedan marcados para revisión de PROMOVER.

## Costo

Pasa de unas 2–3 respuestas por solicitud a unas 7–10. Antes de salir del modo prueba hay que revisar el plan
de Kapso: el cupo gratuito ya se agotó este ciclo solo con el tráfico actual.

## Queda a quien lo construya

Forma del código: función pura en `motor.ts` que, tras cada mensaje, calcula qué falta y arma una sola
respuesta; detección de intención y servicio en un módulo aparte con pruebas; el catálogo debe cargarse
también en estos pasos (`PASOS_SIN_CATALOGO` en `servicio.ts`). `avisarDocumentoProcesado` responde cuando no
quedan documentos por leer. `chat-local.mjs` debe cargar Agendas en solo lectura para probarlo.
Pruebas: las existentes que exigen silencio se reescriben; se suman los diálogos reales del chat del usuario.
No se necesita migración: los campos `preferencia_horario`, `edad`, `servicio_cita_id` ya existen.
Se publica solo después de que el usuario lo pruebe en la terminal.

## Cambio del 2026-12-03: primero los documentos

Pedido del usuario: el bot pide primero los documentos, el OCR extrae la información, el bot le pregunta al
paciente si lo extraído es correcto y luego continúa. Orden nuevo: intención → documentos (orden + historia,
o el plan si ya está en terapias) → confirmación de lo leído (nombre, cédula, EPS, servicio; «SÍ» o qué
corregir) → servicio, EPS, edad, última terapia y horario que falten → registro con resumen, sin volver a
preguntar. Si el OCR no leyó nombre ni cédula, lo dice y los pregunta, y al final sí pide confirmar todo.
Horarios, requisitos, cambio de cita, EPS no atendida y asesor siguen igual.
