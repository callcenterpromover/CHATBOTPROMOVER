// Modo prueba. El número del bot está en coexistencia con la app de WhatsApp Business: TODOS los
// pacientes reales pasan por el webhook. Con el modo prueba encendido (Configuraciones, super_admin)
// el bot solo atiende los números de la tabla `numeros_prueba`; a los demás no les responde ni les
// guarda nada y siguen siendo atendidos por las auxiliares en la app. Ante cualquier error, no se
// atiende (falla cerrada).

import type { SupabaseClient } from "@supabase/supabase-js";
import { esBsuid } from "./bsuid";
import { modoPrueba } from "./estado";

/** Deja solo dígitos y agrega el indicativo de Colombia a los celulares de 10 dígitos. */
export function normalizarTelefono(valor: string): string {
  const v = valor.trim();
  if (esBsuid(v)) return v; // identificador de usuario de WhatsApp: se compara tal cual
  const d = v.replace(/\D/g, "");
  return d.length === 10 && d.startsWith("3") ? `57${d}` : d;
}

/** Válido para la lista: 8 a 15 dígitos tras normalizar, o un identificador de usuario de WhatsApp. */
export function telefonoValido(valor: string): string | null {
  const t = normalizarTelefono(valor);
  return /^\d{8,15}$/.test(t) || esBsuid(t) ? t : null;
}

export function numeroPermitido(telefono: string, lista: readonly string[]): boolean {
  const tel = normalizarTelefono(telefono);
  return tel.length > 0 && lista.some((e) => normalizarTelefono(e) === tel);
}

/** Lee la lista una vez por petición del webhook. Error → lista vacía (nadie es atendido). */
export async function cargarNumerosPrueba(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from("numeros_prueba").select("telefono");
  if (error || !data) return [];
  return data.map((f) => String(f.telefono));
}

/** Filtro del webhook: con modo prueba, la lista de números permitidos; sin él, `null` (todos). */
export async function filtroModoPrueba(db: SupabaseClient): Promise<string[] | null> {
  return (await modoPrueba(db)) ? cargarNumerosPrueba(db) : null;
}

export function atender(telefono: string, filtro: readonly string[] | null): boolean {
  return filtro === null || numeroPermitido(telefono, filtro);
}
