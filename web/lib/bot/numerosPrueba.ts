// Números de prueba del piloto. El número del bot está en coexistencia con la app de WhatsApp
// Business: TODOS los pacientes reales pasan por el webhook. Mientras el piloto no esté aprobado, el
// bot solo atiende los números de la tabla `numeros_prueba` (los gestiona el super_admin en
// Configuración → Números de prueba). A los demás no les responde ni les guarda nada; siguen siendo
// atendidos por las auxiliares en la app, como siempre. Ante cualquier error, no se atiende (falla cerrada).

import type { SupabaseClient } from "@supabase/supabase-js";

/** Deja solo dígitos y agrega el indicativo de Colombia a los celulares de 10 dígitos. */
export function normalizarTelefono(valor: string): string {
  const d = valor.replace(/\D/g, "");
  return d.length === 10 && d.startsWith("3") ? `57${d}` : d;
}

/** Teléfono válido para la lista: 8 a 15 dígitos tras normalizar. */
export function telefonoValido(valor: string): string | null {
  const t = normalizarTelefono(valor);
  return /^\d{8,15}$/.test(t) ? t : null;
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
