import { claseBoton, claseCampo } from "@/app/componentes";
import { agregarNumero, quitarNumero } from "./numeros-actions";

const AVISOS: Record<string, { tono: "ok" | "error"; texto: string }> = {
  agregado: { tono: "ok", texto: "Número agregado. El bot ya le responde." },
  quitado: { tono: "ok", texto: "Número quitado. El bot ya no le responde." },
  telefono: { tono: "error", texto: "Escribe un celular válido, por ejemplo 300 000 0001." },
  guardar: { tono: "error", texto: "No se pudo guardar el cambio. Intenta de nuevo." },
};

/** 573000000001 → +57 300 000 0001 */
function formatear(t: string) {
  return t.length === 12 && t.startsWith("57") ? `+57 ${t.slice(2, 5)} ${t.slice(5, 8)} ${t.slice(8)}` : `+${t}`;
}

type Numero = { telefono: string; etiqueta: string | null };

export function NumerosPrueba({ numeros, error, aviso }: { numeros: Numero[]; error: boolean; aviso?: string }) {
  const a = aviso ? AVISOS[aviso] : undefined;
  return (
    <section id="numeros-prueba" className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-900">Números de prueba</h2>
      <p className="mt-1 max-w-prose text-sm text-slate-600">
        Durante el piloto el bot solo responde a estos números. Los demás pacientes siguen siendo atendidos en la app de
        WhatsApp, como siempre, y el bot no guarda nada de ellos.
      </p>

      {a ? (
        <p
          role={a.tono === "error" ? "alert" : "status"}
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${a.tono === "ok" ? "bg-teal-50 text-teal-900" : "bg-rose-50 text-rose-900"}`}
        >
          {a.texto}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          No se pudo leer la lista. Mientras tanto el bot no responde a nadie.
        </p>
      ) : null}

      {numeros.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No hay números de prueba: el bot no le responde a nadie.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-100 border-y border-slate-100">
          {numeros.map((n) => (
            <li key={n.telefono} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm text-slate-900 tabular-nums">{formatear(n.telefono)}</div>
                {n.etiqueta ? <div className="truncate text-xs text-slate-500">{n.etiqueta}</div> : null}
              </div>
              <form action={quitarNumero.bind(null, n.telefono)}>
                <button
                  type="submit"
                  aria-label={`Quitar ${formatear(n.telefono)}`}
                  className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                >
                  Quitar
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <form action={agregarNumero} className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="block text-xs text-slate-500">
          Celular
          <input name="telefono" required inputMode="tel" placeholder="300 000 0001" maxLength={20} autoComplete="off" className={`${claseCampo} mt-1`} />
        </label>
        <label className="block text-xs text-slate-500">
          Nota (opcional)
          <input name="etiqueta" maxLength={60} placeholder="Celular de pruebas sede" autoComplete="off" className={`${claseCampo} mt-1`} />
        </label>
        <button type="submit" className={claseBoton}>
          Agregar
        </button>
      </form>
      <p className="mt-2 text-xs text-slate-500">Sin indicativo se asume Colombia (+57). Cada cambio queda en la auditoría.</p>
    </section>
  );
}
