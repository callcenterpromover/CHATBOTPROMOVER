"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { telefonoValido } from "@/lib/bot/numerosPrueba";
import { requerirRol } from "@/lib/supabase/server";

const RUTA = "/admin/configuracion";

function volver(parametro: string): never {
  revalidatePath(RUTA);
  redirect(`${RUTA}?${parametro}#numeros-prueba`);
}

// Solo super_admin. La base vuelve a comprobar el rol dentro de cada función.
export async function agregarNumero(formData: FormData) {
  const { supabase } = await requerirRol(["super_admin"]);
  const telefono = telefonoValido(String(formData.get("telefono") ?? ""));
  const etiqueta = String(formData.get("etiqueta") ?? "").trim().slice(0, 60);
  if (!telefono) volver("numero=telefono");
  const { error } = await supabase.rpc("agregar_numero_prueba", { p_telefono: telefono, p_etiqueta: etiqueta });
  if (error) volver("numero=guardar");
  volver("numero=agregado");
}

export async function quitarNumero(telefono: string) {
  const { supabase } = await requerirRol(["super_admin"]);
  const t = telefonoValido(telefono);
  if (!t) volver("numero=telefono");
  const { error } = await supabase.rpc("quitar_numero_prueba", { p_telefono: t });
  if (error) volver("numero=guardar");
  volver("numero=quitado");
}
