import { describe, expect, it } from "vitest";
import { normalizarTelefono, numeroPermitido, telefonoValido } from "./numerosPrueba";

const LISTA = ["573000000001", "573000000002", "573000000003"];

describe("numeroPermitido", () => {
  it("lista vacía no atiende a nadie", () => {
    expect(numeroPermitido("573000000001", [])).toBe(false);
  });

  it("acepta los números de la lista con o sin indicativo", () => {
    expect(numeroPermitido("573000000001", LISTA)).toBe(true);
    expect(numeroPermitido("3000000003", LISTA)).toBe(true);
    expect(numeroPermitido("573000000002", ["3000000002"])).toBe(true);
  });

  it("rechaza números que no están en la lista", () => {
    expect(numeroPermitido("573001112233", LISTA)).toBe(false);
  });

  it("no confunde un número parcial o vacío", () => {
    expect(numeroPermitido("5730000000011", LISTA)).toBe(false);
    expect(numeroPermitido("", LISTA)).toBe(false);
  });
});

describe("normalizarTelefono y telefonoValido", () => {
  it("agrega 57 solo a celulares colombianos de 10 dígitos", () => {
    expect(normalizarTelefono("300 000 0001")).toBe("573000000001");
    expect(normalizarTelefono("+57 300 000 0001")).toBe("573000000001");
    expect(normalizarTelefono("14155550100")).toBe("14155550100");
  });

  it("valida longitud tras normalizar", () => {
    expect(telefonoValido("300-000-0001")).toBe("573000000001");
    expect(telefonoValido("12345")).toBeNull();
    expect(telefonoValido("abc")).toBeNull();
    expect(telefonoValido("1234567890123456")).toBeNull();
  });
});
