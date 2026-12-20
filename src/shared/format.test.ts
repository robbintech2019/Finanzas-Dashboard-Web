import { describe, expect, it } from "vitest";
import { formatTyped, money, parseTyped, setNumberLocale, suggestCurrency } from "./format";
import { emptyBudget } from "./defaults";

describe("formatTyped", () => {
  it("agrupa miles con punto", () => {
    expect(formatTyped("1234567")).toBe("1.234.567");
    expect(formatTyped("1.234.5678")).toBe("12.345.678");
  });
  it("usa coma decimal con máximo 2 decimales", () => {
    expect(formatTyped("1234,567")).toBe("1.234,56");
    expect(formatTyped("0,5")).toBe("0,5");
    expect(formatTyped(",5")).toBe("0,5");
  });
  it("ignora letras y ceros a la izquierda", () => {
    expect(formatTyped("ab007")).toBe("7");
    expect(formatTyped("")).toBe("");
  });
});

describe("formatTyped con punto decimal (USD, Puerto Rico)", () => {
  it("agrupa miles con coma y usa punto decimal", () => {
    expect(formatTyped("1234567", ".")).toBe("1,234,567");
    expect(formatTyped("1234.567", ".")).toBe("1,234.56");
    expect(formatTyped("12.50", ".")).toBe("12.50");
    expect(formatTyped(".5", ".")).toBe("0.5");
  });
  it("reagrupa lo ya formateado y descarta comas sobrantes", () => {
    expect(formatTyped("1,234,5678", ".")).toBe("12,345,678");
    expect(formatTyped("1.2.3", ".")).toBe("1.23");
  });
});

describe("parseTyped", () => {
  it("lee coma decimal (CRC)", () => {
    expect(parseTyped("1.234,56")).toBe(1234.56);
    expect(parseTyped("")).toBe(0);
  });
  it("lee punto decimal (USD)", () => {
    expect(parseTyped("12.50", ".")).toBe(12.5);
    expect(parseTyped("1,234.56", ".")).toBe(1234.56);
  });
  it("rechaza dos separadores decimales", () => {
    expect(parseTyped("1,2,3")).toBeNull();
    expect(parseTyped("1.2.3", ".")).toBeNull();
  });
});

describe("formatTyped y parseTyped con signo (saldos negativos)", () => {
  it("conserva el signo solo si se permite", () => {
    expect(formatTyped("-1234.5", ".", true)).toBe("-1,234.5");
    expect(formatTyped("-1234.5", ".")).toBe("1,234.5");
    expect(parseTyped("-1,234.50", ".", true)).toBe(-1234.5);
    expect(parseTyped("-1,234.50", ".")).toBe(1234.5);
    expect(parseTyped("-", ".", true)).toBe(0);
  });

  it("ida y vuelta: lo que se escribe es lo que se guarda (propiedad 7)", () => {
    // Generador simple con semilla fija: sin dependencias nuevas.
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (const sep of [",", "."] as const) {
      for (let i = 0; i < 300; i++) {
        const cents = Math.floor(rnd() * 1e11);
        const v = (rnd() < 0.3 ? -1 : 1) * (cents / 100);
        const typed = (v < 0 ? "-" : "") + Math.abs(v).toFixed(2).replace(".", sep);
        expect(parseTyped(formatTyped(typed, sep, true), sep, true)).toBeCloseTo(v, 2);
      }
    }
  });
});

describe("suggestCurrency", () => {
  it("elige la moneda por la región del navegador", () => {
    expect(suggestCurrency(["es-PR"])).toBe("USD");
    expect(suggestCurrency(["en-US", "es"])).toBe("USD");
    expect(suggestCurrency(["es-CR"])).toBe("CRC");
    expect(suggestCurrency(["es-ES"])).toBe("EUR");
    expect(suggestCurrency(["es-MX"])).toBe("MXN");
  });
  it("usa la primera región conocida y si no hay ninguna, USD", () => {
    expect(suggestCurrency(["fr", "es-CO"])).toBe("COP");
    expect(suggestCurrency(["es-419"])).toBe("USD");
    expect(suggestCurrency(["fr"])).toBe("USD");
    expect(suggestCurrency([])).toBe("USD");
  });
});

describe("emptyBudget según la moneda", () => {
  it("guarda la moneda elegida y un tipo de cambio acorde", () => {
    expect(emptyBudget("USD")).toMatchObject({ baseCurrency: "USD", exchangeRate: 1 });
    expect(emptyBudget()).toMatchObject({ baseCurrency: "CRC", exchangeRate: 445 });
  });
});

describe("money", () => {
  it("muestra el dólar como $ (sin «US») y respeta el formato de la moneda principal", () => {
    setNumberLocale("USD");
    expect(money(1234.5, "USD")).toBe("$1,234.50");
    expect(money(-9499.41, "USD")).toBe("-$9,499.41");
    setNumberLocale("CRC");
    expect(money(1500, "CRC")).toMatch(/^₡\s?1\s?500$/);
    expect(money(12.5, "USD")).toMatch(/^\$\s?12,50$/);
  });
});
