import { describe, expect, it } from "vitest";
import { estadoRecoleccion, extraerDocumento, extraerNombre } from "./recoleccion";

describe("datos escritos por el paciente", () => {
  it.each([
    ["1000000020", "1000000020"],
    ["CC 1.000.000.020", "1000000020"],
    ["mi cédula es 31 939 446", "31939446"],
    ["tengo 45 años", null],
    ["Mi número es 3001234567", null],
    ["celular 3001234567, cédula 1000000020", "1000000020"],
    ["orden 4567890", null],
    ["Laura Prueba\n1.000.000.020", "1000000020"],
    ["Mi cédula es 1000000020.", "1000000020"],
    ["pasaporte AB1234567", "AB1234567"],
    ["Me llamo John Prueba Smith, pasaporte AB1234567", "AB1234567"],
    ["código AB1234567", null],
    ["Gilberto Prueba Paz, cc 94512", "94512"],
    ["tengo 94512 pesos", null],
    ["cc 1000-000-053", "1000000053"],
    ["la cita fue el 12-05-2026", null],
    ["registro civil 1100000031", "1100000031"],
    ["Médico: Dr. Ficticio. Registro 123456.", null],
  ])("documento en «%s»", (texto, esperado) => expect(extraerDocumento(texto)).toBe(esperado));

  it.each([
    ["Laura Prueba Veinte", "Laura Prueba Veinte"],
    ["Hola, mi nombre es juan pérez", "Juan Pérez"],
    ["1000000020 María Gómez", "María Gómez"],
    ["hola buenas tardes", null],
    ["quiero una cita", null],
    ["Buenas tardes necesito una cita de fisioterapia para mi mamá", null],
    ["Quiero agendar terapia física", null],
    ["Hola, ¿cuánto se demora?", null],
    ["Te envío los documentos", null],
    ["Muchas gracias", null],
    ["Buenas tardes, María de los Ángeles Pérez", "María de los Ángeles Pérez"],
    ["me llamo Juan Pérez y necesito una cita", "Juan Pérez"],
    ["soy la mamá del paciente", null],
    ["Nombre: ANA LUCÍA GÓMEZ\nCC 1000000020", "Ana Lucía Gómez"],
    ["CC 1000000020 Pedro Ramírez", "Pedro Ramírez"],
    ["Hola\nCarlos Andrés Ruiz Mora\nadjunto la orden", "Carlos Andrés Ruiz Mora"],
    ["se llama ramiro prueba", "Ramiro Prueba"],
    ["Mi papá se llama Ramiro Prueba Gómez, cédula 16000028", "Ramiro Prueba Gómez"],
    ["su nombre es Ana Prueba", "Ana Prueba"],
    ["¿cómo se llama el doctor?", null],
    ["Pedro Prueba Salas, 1000000033, terapia física", "Pedro Prueba Salas"],
    ["Hola, Salud Total, terapia", null],
    ["Cali, Valle del Cauca", null],
    ["Hola, quiero una cita, gracias", null],
    ["me llamo josé maría peña-gómez 1000000054", "José María Peña-Gómez"],
    ["My name is Mary Prueba, ID 1000000059", "Mary Prueba"],
    ["Hello, I need an appointment", null],
    ["Me llamo John Prueba Smith, pasaporte AB1234567", "John Prueba Smith"],
    ["Ahora mi hijo: Mateo Prueba Ramos TI 1100000057", "Mateo Prueba Ramos"],
    ["Perdón, me equivoqué, la cédula es 1000000051", null],
    ["C.C.1.000.000.072 Sr. Carlos Prueba Mesa", "Carlos Prueba Mesa"],
    ["Doña Rosa Prueba Vega", "Rosa Prueba Vega"],
    ["Diana Prueba Vélez 1000000029", "Diana Prueba Vélez"],
    ["Mi nombre está mal, es Luis Alberto Prueba Mena", "Luis Alberto Prueba Mena"],
    ["Soy Ana Prueba Lugo, mi hijo es Luis Prueba Lugo, TI 1100000131", "Luis Prueba Lugo"],
    ["Mi mamá se llama Rosa Prueba Vega", "Rosa Prueba Vega"],
    ["Laura Prueba Gómez 😊 cc 1000000132", "Laura Prueba Gómez"],
    ["Mi hijo también necesita: Sara Prueba", "Sara Prueba"],
    ["Mi papá Pedro Prueba Lasso necesita terapia, cc 1000000153", "Pedro Prueba Lasso"],
    ["La cita de fisioterapia es para Juan Prueba Ríos cc 1000000154", "Juan Prueba Ríos"],
    ["Es para mi abuela, Rosa Prueba Vega, cc 1000000155", "Rosa Prueba Vega"],
  ])("nombre en «%s»", (texto, esperado) => expect(extraerNombre(texto)).toBe(esperado));
});

describe("¿llegó todo?", () => {
  const ok = { documento: "1", nombre: "Ana Prueba" };
  it("orden e historia, o plan", () => {
    expect(estadoRecoleccion(ok, [{ tipo_documento: "ORDEN", estado: "COMPLETADO" }, { tipo_documento: "HISTORIA", estado: "COMPLETADO" }]).tipo).toBe("COMPLETA");
    expect(estadoRecoleccion(ok, [{ tipo_documento: "PLAN", estado: "COMPLETADO" }]).tipo).toBe("COMPLETA");
  });
  it("la cédula y el nombre leídos de la orden cuentan como recibidos", () => {
    const docs = [{ tipo_documento: "PLAN", estado: "COMPLETADO" }];
    const campos = [{ campo: "DOCUMENTO", confianza: "ALTA", valor_ocr: "1000000020" }, { campo: "NOMBRE", confianza: "MEDIA", valor_ocr: "ANA PRUEBA" }];
    expect(estadoRecoleccion({}, docs, campos).tipo).toBe("COMPLETA");
  });
  it("un dato leído con confianza baja no cuenta", () => {
    const e = estadoRecoleccion({ documento: "1" }, [{ tipo_documento: "PLAN", estado: "COMPLETADO" }], [{ campo: "NOMBRE", confianza: "BAJA", valor_ocr: "A?A" }]);
    expect(e).toMatchObject({ tipo: "FALTAN", faltan: ["el nombre completo"] });
  });
  it("mientras se leen documentos no dice qué falta", () => {
    expect(estadoRecoleccion(ok, [{ tipo_documento: "DESCONOCIDO", estado: "PENDIENTE" }]).tipo).toBe("LEYENDO");
  });
  it("sin documentos pide orden e historia (o plan)", () => {
    const e = estadoRecoleccion({}, []);
    expect(e).toMatchObject({ tipo: "FALTAN" });
    if (e.tipo === "FALTAN") expect(e.faltan).toEqual(["el número de cédula", "el nombre completo", "la orden médica", "la historia clínica (o, si ya estás en terapias, solo el plan de tratamiento)"]);
  });
});
