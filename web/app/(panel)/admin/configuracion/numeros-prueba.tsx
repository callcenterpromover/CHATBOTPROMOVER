import { claseBoton, claseCampo } from "@/app/componentes";
import { Interruptor } from "./interruptor";
import { agregarNumero, quitarNumero } from "./numeros-actions";

const AVISOS: Record<string, { tono: "ok" | "error"; texto: string }> = {
  agregado: { tono: "ok", texto: "Número agregado a la lista." },
  quitado: { tono: "ok", texto: "Número quitado de la lista." },
  telefono: { tono: "error", texto: "Escribe un celular válido (por ejemplo 300 000 0001) o el identificador de WhatsApp (por ejemplo CO.1234567890)." },
  guardar: { tono: "error", texto: "No se pudo guardar el cambio. Intenta de nuevo." },
};

/** 573000000001 → +57 300 000 0001 */
function formatear(t: string) {
  if (!/^\d+$/.test(t)) return `Usuario de WhatsApp ${t}`; // identificador cuando Meta oculta el teléfono
  return t.length === 12 && t.startsWith("57") ? `+57 ${t.slice(2, 5)} ${t.slice(5, 8)} ${t.slice(8)}` : `+${t}`;
}

type Numero = { telefono: string; etiqueta: string | null };

/**
 * Recuadro único del modo prueba: el interruptor y la lista de números van juntos para que se entienda
 * que, con el modo encendido, solo esos números pueden usar el bot.
 */
export function NumerosPrueba({
  modoPrueba,
  numeros,
  error,
  aviso,
}: {
  modoPrueba: boolean;
  numeros: Numero[];
  error: boolean;
  aviso?: string;
}) {
  const a = aviso ? AVISOS[aviso] : undefined;
  return (
    <section
      id="numeros-prueba"
      className={`scroll-mt-20 rounded-xl border bg-white p-5 ${modoPrueba ? "border-teal-300 ring-1 ring-teal-100" : "border-slate-200"}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">Modo prueba</h2>
          <p className="mt-1 max-w-prose text-sm text-slate-600">
            {modoPrueba
              ? "Encendido: el bot solo atiende los números de esta lista. Los demás pacientes no reciben respuestas del bot, no se guarda nada de ellos y el equipo los atiende en la app de WhatsApp, como siempre."
              : "Apagado: el bot atiende a todos los que escriban. La lista se conserva y vuelve a aplicarse cuando enciendas el modo prueba."}
          </p>
        </div>
        <Interruptor
          clave="prueba"
          activoInicial={modoPrueba}
          textos={{
            encendido: "Encendido",
            apagado: "Apagado",
            confirmarEncender: {
              titulo: "¿Encender el modo prueba?",
              detalle: "El bot solo atenderá los números de la lista. Los demás pacientes dejarán de recibir respuestas automáticas y el equipo deberá atenderlos en la app.",
              boton: "Sí, encender",
            },
            confirmarApagar: {
              titulo: "¿Apagar el modo prueba?",
              detalle: "El bot empezará a responder a TODOS los pacientes que escriban, no solo a los de la lista. Hazlo solo con el piloto aprobado.",
              boton: "Sí, apagar",
            },
          }}
        />
      </div>

      <div className={`mt-4 border-t border-slate-100 pt-4 ${modoPrueba ? "" : "opacity-60"}`}>
        <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase">
          Números permitidos ({numeros.length})
        </h3>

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
            No se pudo leer la lista. Mientras tanto, con el modo prueba encendido, el bot no responde a nadie.
          </p>
        ) : null}

        {numeros.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            La lista está vacía{modoPrueba ? ": el bot no le responde a nadie." : "."}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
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

        <form action={agregarNumero} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="block text-xs text-slate-500">
            Celular
            <input name="telefono" required placeholder="300 000 0001" maxLength={140} autoComplete="off" className={`${claseCampo} mt-1`} />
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
      </div>
    </section>
  );
}
