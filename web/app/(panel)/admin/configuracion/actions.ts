"use server";

import { revalidatePath } from "next/cache";
import { requerirRol } from "@/lib/supabase/server";

export type ClaveConfiguracion = "bot" | "ocr" | "prueba";
export type ResultadoInterruptor = { activo: boolean; aviso: { tono: "ok" | "error"; texto: string } | null };

const AVISOS: Record<ClaveConfiguracion, { encendido: string; apagado: string }> = {
  bot: {
    encendido: "Bot de WhatsApp encendido: responde automáticamente a los pacientes.",
    apagado: "Bot de WhatsApp pausado: no responderá mensajes hasta que lo enciendas.",
  },
  ocr: {
    encendido: "OCR reanudado: el lector vuelve a tomar los documentos en cola.",
    apagado: "OCR pausado: los documentos quedan en cola hasta que lo reanudes.",
  },
  prueba: {
    encendido: "Modo prueba encendido: el bot solo atiende los números de la lista.",
    apagado: "Modo prueba apagado: el bot atiende a todos los que escriban.",
  },
};

/** Enciende o apaga el bot, el OCR o el modo prueba. Solo super_admin (la base también lo verifica). */
export async function cambiarConfiguracion(previo: ResultadoInterruptor, formData: FormData): Promise<ResultadoInterruptor> {
  const { supabase } = await requerirRol(["super_admin"]);
  const clave = formData.get("clave");
  if (clave !== "bot" && clave !== "ocr" && clave !== "prueba") return previo;
  const activo = formData.get("activo") === "1";
  const { error } = await supabase.rpc("cambiar_configuracion", { p_clave: clave, p_valor: activo });
  if (error) return { activo: !activo, aviso: { tono: "error", texto: "No se pudo guardar el cambio. Intenta de nuevo." } };
  revalidatePath("/", "layout");
  return { activo, aviso: { tono: "ok", texto: activo ? AVISOS[clave].encendido : AVISOS[clave].apagado } };
}
