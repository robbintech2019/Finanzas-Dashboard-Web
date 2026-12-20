import { describe, expect, it } from "vitest";
import { formatTyped, parseTyped } from "./format";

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
