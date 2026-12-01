import type { SupabaseClient } from "@supabase/supabase-js";

/** ¿Está encendido el bot de WhatsApp? Ante cualquier duda (sin fila o error) se considera pausado. */
export async function botActivo(db: SupabaseClient): Promise<boolean> {
  const { data, error } = await db.from("configuracion_bot").select("activo").eq("id", 1).maybeSingle();
  return !error && data?.activo === true;
}

/**
 * ¿Está encendido el modo prueba (Configuraciones)? Con él encendido el bot solo atiende los números de
 * prueba. Ante cualquier duda se considera encendido (falla cerrada: nunca se abre a todos por error).
 */
export async function modoPrueba(db: SupabaseClient): Promise<boolean> {
  const { data, error } = await db.from("configuracion_bot").select("modo_prueba").eq("id", 1).maybeSingle();
  return error || !data ? true : data.modo_prueba !== false;
}
