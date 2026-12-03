/**
 * Identificador de usuario de WhatsApp (BSUID, p. ej. «CO.1000000000000001»). Meta lo envía en lugar del
 * teléfono cuando la persona usa un nombre de usuario de WhatsApp; para responderle se usa `recipient`.
 */
export const BSUID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;
export const esBsuid = (valor: string) => BSUID.test(valor);
