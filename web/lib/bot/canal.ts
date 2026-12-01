// Envío de mensajes al paciente por WhatsApp (Kapso o la API de Meta). No se guarda el texto enviado.

import type { SupabaseClient } from "@supabase/supabase-js";
import { enviarPorKapso } from "./kapso";
import type { Canal } from "./motor";

async function enviarWhatsApp(telefono: string, texto: string) {
  const token = process.env.META_WHATSAPP_TOKEN;
  const numeroId = process.env.META_PHONE_NUMBER_ID;
  const version = process.env.META_API_VERSION ?? "v23.0";
  if (!token || !numeroId) throw new Error("falta_configuracion_meta");

  const r = await fetch(`https://graph.facebook.com/${version}/${numeroId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: telefono,
      type: "text",
      text: { body: texto, preview_url: false },
    }),
  });
  if (!r.ok) throw new Error(`meta_envio_${r.status}`);
}

const MAX_TEXTO = 4096; // límite de WhatsApp por mensaje

/** Junta las respuestas de un turno en el menor número de mensajes (cada mensaje cuenta para el límite mensual). */
export function agrupar(textos: string[]): string[] {
  const salida: string[] = [];
  for (const t of textos.map((x) => x.trim()).filter(Boolean)) {
    const ultimo = salida.at(-1);
    if (ultimo !== undefined && ultimo.length + 2 + t.length <= MAX_TEXTO) salida[salida.length - 1] = `${ultimo}\n\n${t}`;
    else salida.push(t.slice(0, MAX_TEXTO));
  }
  return salida;
}

// `db` y `canal` se conservan en la firma: hoy el único canal es WhatsApp.
export async function enviar(_db: SupabaseClient, _canal: Canal, telefono: string, respuestas: string[]) {
  const textos = agrupar(respuestas);
  if (!textos.length) return;
  // Con credenciales de Kapso se envía por su proxy; si no, directo por la API de Meta.
  const envio = process.env.KAPSO_API_KEY ? enviarPorKapso : enviarWhatsApp;
  for (const texto of textos) await envio(telefono, texto); // en orden
}
