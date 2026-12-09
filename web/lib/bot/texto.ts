// Reglas de texto del bot: qué quiere decir un mensaje del paciente. Funciones puras, sin estado.
import type { Accion } from "./motor";

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[*_~¡!¿?.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const SI = /^(si|s|claro|acepto|autorizo|de acuerdo|ok|okay|dale|listo si|si acepto|si autorizo|si senor|si senora)$/;
export const NO = /^(no|n|no acepto|no autorizo|no gracias)$/;
export const NO_SE = /^(no se|no sabe|no recuerdo|no me acuerdo|no estoy segur[oa]|ns)$/;
export const NO_TENGO = /\bno (la |lo |las |los )?tengo\b|\bno tengo (la |el )?(orden|ops|plan|historia)\b|\bpero no (la |el )?(orden|historia|plan)\b/;

// Pedir una persona (flujo corto). Más estricto que la regla del flujo por pasos: «para otra persona» no cuenta.
export const PIDE_PERSONA =
  /\b(asesor|asesora|humano|agente|operador|operadora|secretari[ao]|recepcionista|hablar con (alguien|una persona)|(con )?una persona (por favor|real)|me (pueden|puede|podrian|podria) (llamar|marcar|contactar)|que me (llamen|marquen|contacten)|llamenme|me llaman al)\b|^una persona$/;
// El paciente corrige un dato que ya dio.
/** Primera palabra sin tildes ni mayúsculas, para comparar nombres. */
export const clave1 = (nombre: string) => normalizar(nombre).split(" ")[0];
// El paciente corrige un dato: palabras claras de corrección, o «perdón/error» junto al dato que corrige.
// «Disculpe, mi hija también necesita…» no es una corrección.
export const CORRIGE = /\bsino\b|\bno es \d|\b(me equivoque|equivocad[oa]|corrijo|correccion|corregir|corrige|la correcta|el correcto|no es ese|esta mal|era mal)\b/;
export const CORRIGE_SUAVE = /\b(perdon|disculp\w*|error|en realidad)\b/;
export const MENCIONA_DATO = /\b(cedula|documento|numero|nombre|apellidos?|ti|tarjeta)\b/;
export const esCorreccion = (t: string) => CORRIGE.test(t) || (CORRIGE_SUAVE.test(t) && MENCIONA_DATO.test(t));
// La cita es para otra persona distinta de quien escribe: sus datos reemplazan los que ya estaban
// (la mamá escribió primero su propia cédula).
export const PARA_PACIENTE =
  /\b(la cita es para|el paciente es|la paciente es|para mi (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe))\b/;
// Pide para una persona más («mi hija también necesita»): se registra aparte, con NUEVA.
export const OTRO_PACIENTE =
  /\b(tambien|ademas)\b.*\b(mi|su) (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe|familiar)\b|\b(mi|su) (hijo|hija|mama|papa|madre|padre|esposo|esposa|abuel[oa]|niet[oa]|herman[oa]|tio|tia|bebe)\b.*\b(tambien|ademas)\b|\botra (cita|solicitud) para\b|\botro paciente\b|\botra persona\b/;
// Pide una solicitud nueva: «NUEVA», «nueva solicitud por favor…», «otra solicitud».
// «Nueva EPS» es el nombre de una EPS, no el comando.
export const ES_NUEVA =
  /^n(?:ue|eu)va\b(?! eps)|\bnueva solicitud\b|\botra solicitud\b|\b(?:sacar|pedir|solicitar|registrar|hacer|agendar) otra\b|\botra (?:cita|orden)\b(?! para)/;
// Dice que el dato está en la foto («se ve en la foto», «ahí dice»): no se pudo leer, se pide escrito.
export const REFIERE_FOTO =
  /\b(?:se ve|esta|estan|aparece|aparecen|sale|salen|viene|vienen|dice|lo dice)\b.*\ben (?:la|el|las|los) (?:foto|fotos|imagen|imagenes|orden|documento|documentos|plan|historia|papel|tarjeta)\b|\ben (?:la|el|las|los) (?:foto|fotos|imagen|imagenes|orden|documento|documentos|plan|historia|papel|tarjeta)\b.*\b(?:dice|sale|esta|estan|aparece|aparecen)\b|^(?:ahi|alli) (?:esta|estan|sale|dice|aparece)\b|\b(?:mira|revisa|lee) (?:la|las) fotos?\b|\blee ?l[oa]s?\b|\bleel[oa]s?\b|^(?:la|lo|el|los|las) (?:de|que (?:esta|sale|dice) en) (?:la|las) fotos?$/;
// Anuncia que va a enviar algo («aquí va la orden»): no se le recuerda lo que falta en ese momento.
export const ANUNCIA_ENVIO =
  /\b(aqui va|ahi va|aqui van|ahi van|te envio|les envio|le envio|te mando|les mando|le mando|adjunto|ya (la|lo|las|los) (mando|envio)|enseguida (la|lo|las|los) (mando|envio)|(se|te|les|le) (la|lo|las|los) (mando|envio|paso)|(ahorita|ahora|mas tarde|luego|despues|manana|en un momento|en un rato) (la |lo |las |los |se las |se los |te las |les )?(mando|envio|paso))\b/;
// Cancelar o cambiar una cita ya asignada: no es desistir de esta solicitud; lo atiende el equipo.
export const CAMBIO_CITA =
  /\b(cancelar|cancelo|cambiar|mover|reprogramar|aplazar)( la| mi)? cita (del|de el|para el|que tengo|asignada|programada)\b|\breprogram\w*\b/;


// Desistir: la palabra sola o una frase clara («ya no quiero la cita», «desisto de la cita», «cancelen
// la solicitud»). «Ya no me duele tanto» no cuenta.
export const CANCELAR_FRASE =
  /^(cancelar|cancela|cancelo|cancelen|ya no|desisto|no quiero continuar)$|\bdesisto\b|\b(cancelar|cancela|cancelo|cancelen|anular|anulen)( la| mi)? (cita|solicitud)\b|\bya no (quiero|necesito|requiero|voy a necesitar)( la| una| mi)? (cita|solicitud|terapia|terapias)\b|\bno (quiero|necesito) (continuar|seguir)( con (la|el|mi) (solicitud|proceso|cita|tramite))?$/;
// Si la frase sigue con otra cosa («…y pedir otra», «…les mando la nueva») no es desistir.
export const SIGUE = /\b(y pedir|pedir otra|otra cita|les mando|les envio|te mando|te envio|la nueva|el nuevo|nueva orden)\b/;
// La frase puede venir sola o como un trozo entre comas («Ya no, cancelar»).
export const CANCELAR = {
  test: (t: string) =>
    [t, ...t.split(/[,;]/).map((p) => p.trim())].some((p) => CANCELAR_FRASE.test(p)) &&
    !SIGUE.test(t) &&
    !CAMBIO_CITA.test(t) &&
    !PIDE_PERSONA.test(t), // «No quiero seguir, pásame con un asesor»: pide una persona, no desiste
};
// Respuesta negativa al aviso de tratamiento de datos (antes de que exista la solicitud).
export const RECHAZO = /^(no|n|no acepto|no autorizo|no gracias|no quiero|no estoy de acuerdo)$/;
export const ALERTA_DESISTE: Accion = { tipo: "alerta", codigo: "PACIENTE_DESISTE", detalle: "El paciente escribió que no desea continuar. Confirmar y cerrar la solicitud con el motivo «El paciente desistió»." };
export const ALERTA_EPS: Accion = { tipo: "alerta", codigo: "EPS_FUERA_DE_ALCANCE", detalle: "El paciente dice que su EPS no es Salud Total ni SOS. El bot le indicó que el equipo revisará si se puede atender." };
// EPS que este canal no atiende (solo Salud Total y SOS). Devuelve el nombre como lo escribió el paciente.
export const EPS_OTRAS: [RegExp, string][] = [
  [/\b(col)?sanitas\b/, "Sanitas"], [/\bcolmedica\b/, "Colmédica"], [/\ballianz\b/, "Allianz"],
  [/\b(poliza|medicina prepagada|prepagada)\b/, "Póliza o medicina prepagada"],
  [/\b(es|sera|seria|soy|como|por) particular\b|^particular$|\b(consulta|cita|pago) particular\b/, "Particular"],
  [/\barl\b|\bpositiva\b|\bcolmena\b|accidente (de|del) trabajo|accidente laboral/, "ARL"], [/\bsoat\b|accidente de transito/, "SOAT"], [/\bsura\b/, "Sura"], [/\bnueva eps\b/, "Nueva EPS"], [/\bcoomeva\b/, "Coomeva"],
  [/\bcompensar\b/, "Compensar"], [/\bfamisanar\b/, "Famisanar"], [/\bemssanar\b/, "Emssanar"], [/\basmet\b/, "Asmet Salud"],
  [/\bcomfenalco\b/, "Comfenalco"], [/\bcoosalud\b/, "Coosalud"], [/\bmutual ser\b/, "Mutual Ser"], [/\baliansalud\b/, "Aliansalud"],
  [/\bsavia salud\b/, "Savia Salud"], [/\bmedimas\b/, "Medimás"],
];
export function epsNoAtendida(t: string): string | null {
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
export function esCortesia(t: string): boolean {
  const letras = t.replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  return !letras || /^(muchas |mil )?gracias( por (la|su) (atencion|ayuda|informacion))?( (doctor|doctora|senor|senora))?$|^(ok|okey|vale|listo|perfecto|bueno|dale|bendiciones|igualmente|de nada|amen|entendido|super)( gracias)?$/.test(letras)
    || /^((muy|tan|que|super) amable|dios (le|te|les) pague|dios (lo|la|te|los|las) bendiga|mil bendiciones|que dios (le|te|les) pague|gracias (muy|que) amable|feliz (dia|tarde|noche))( gracias)?$/.test(letras);
}
export const ALERTA_CAMBIO_CITA: Accion = { tipo: "alerta", codigo: "CAMBIO_CITA", detalle: "El paciente quiere cancelar o cambiar una cita ya asignada. Contactarlo por WhatsApp." };
export const ALERTA_PERSONA: Accion = { tipo: "alerta", codigo: "SOLICITA_PERSONA", detalle: "El paciente pidió hablar con una persona. Contactarlo por WhatsApp." };

export const esSi =(t: string) => SI.test(normalizar(t));
export const esNo = (t: string) => NO.test(normalizar(t));
