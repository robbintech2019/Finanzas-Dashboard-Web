import type { Currency, NextPayday } from "./calc";
import type { BaseCurrency } from "./schema";

/**
 * `locale` fija cómo se escriben y muestran los números cuando esa es la moneda principal
 * (p. ej. USD usa el formato de Puerto Rico: 1,234.56; CRC el de Costa Rica: 1.234,56).
 */
export const CURRENCY_META: Record<BaseCurrency, { symbol: string; label: string; decimals: number; locale: string }> = {
  CRC: { symbol: "₡", label: "Colones costarricenses (CRC)", decimals: 0, locale: "es-CR" },
  USD: { symbol: "$", label: "Dólares estadounidenses (USD)", decimals: 2, locale: "es-PR" },
  EUR: { symbol: "€", label: "Euros (EUR)", decimals: 2, locale: "es-ES" },
  MXN: { symbol: "MX$", label: "Pesos mexicanos (MXN)", decimals: 0, locale: "es-MX" },
  COP: { symbol: "COP", label: "Pesos colombianos (COP)", decimals: 0, locale: "es-CO" },
  CLP: { symbol: "CLP", label: "Pesos chilenos (CLP)", decimals: 0, locale: "es-CL" },
  PEN: { symbol: "S/", label: "Soles peruanos (PEN)", decimals: 2, locale: "es-PE" },
  ARS: { symbol: "ARS", label: "Pesos argentinos (ARS)", decimals: 0, locale: "es-AR" },
};

/** Separador decimal que se escribe en los campos numéricos. */
export type DecimalSep = "," | ".";

/** Formato numérico activo: lo fija la moneda principal del presupuesto (ver `setNumberLocale`). */
let locale = "es-CR";
let decimalSep: DecimalSep = ",";
const fmtCache = new Map<Currency, Intl.NumberFormat>();
let pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
let dayMonth = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });

/** Usa el formato numérico propio de la moneda principal. No hace nada si ya está activo. */
export function setNumberLocale(base: BaseCurrency) {
  const next = CURRENCY_META[base]?.locale ?? "es-CR";
  if (next === locale) return;
  locale = next;
  const dec = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal")?.value;
  decimalSep = dec === "." ? "." : ",";
  fmtCache.clear();
  pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  dayMonth = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
}
export const numberLocale = () => locale;
export const typedDecimalSep = (): DecimalSep => decimalSep;

function getFormatter(c: Currency): Intl.NumberFormat {
  let f = fmtCache.get(c);
  if (!f) {
    const decimals = CURRENCY_META[c]?.decimals ?? 2;
    f = new Intl.NumberFormat(locale, { style: "currency", currency: c, maximumFractionDigits: decimals });
    fmtCache.set(c, f);
  }
  return f;
}

/** Monto con el símbolo propio de la app (p. ej. «$1,234.50» o «₡1 500» en lugar de «USD» o «CRC» según el formato activo). */
export const money = (v: number, c: Currency) =>
  getFormatter(c)
    .formatToParts(v)
    .map((p) => (p.type === "currency" ? currencySymbol(c) : p.value))
    .join("");
export const currencySymbol = (c: Currency) => CURRENCY_META[c]?.symbol ?? c;
export const percent = (v: number) => pct.format(v);
/** Número con 1 decimal en el formato activo (p. ej. meses de colchón: 5.7 o 5,7). */
export const oneDecimal = (v: number) => v.toFixed(1).replace(".", decimalSep);
export const months = (m: number | null) =>
  m === null ? "sin pago mensual" : m === Infinity ? "No alcanza" : m === 0 ? "Pagada" : m >= 24 ? `${(m / 12).toFixed(1).replace(".", decimalSep)} años` : `${m} meses`;

/** Formato corto para el próximo ingreso: «hoy (15 dic)», «mañana (16 dic)» o «30 dic (en 15 días)». */
export function formatNextPayday(p: NextPayday): string {
  const label = dayMonth.format(new Date(`${p.date}T00:00:00Z`));
  if (p.daysUntil === 0) return `hoy (${label})`;
  if (p.daysUntil === 1) return `mañana (${label})`;
  return `${label} (en ${p.daysUntil} días)`;
}

/** true si el texto empieza con signo menos (ignorando espacios). */
const startsNegative = (raw: string) => /^\s*-/.test(raw);

/**
 * Da formato mientras se escribe (máximo 2 decimales).
 * Con coma decimal: 1234567,5 → 1.234.567,5. Con punto decimal: 1234567.5 → 1,234,567.5.
 * Con `allowNegative`, un «-» al inicio se conserva (saldos de cuentas que quedaron en negativo).
 */
export function formatTyped(raw: string, sep: DecimalSep = ",", allowNegative = false): string {
  const group = sep === "," ? "." : ",";
  const sign = allowNegative && startsNegative(raw) ? "-" : "";
  const keep = raw.replace(sep === "," ? /[^\d,]/g : /[^\d.]/g, "");
  const i = keep.indexOf(sep);
  const intPart = (i === -1 ? keep : keep.slice(0, i)).replace(/^0+(?=\d)/, "");
  const dec = i === -1 ? null : keep.slice(i + 1).split(sep).join("").slice(0, 2);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return sign + (dec === null ? grouped : `${grouped || "0"}${sep}${dec}`);
}

/** Texto ya formateado → número (null si tiene más de un separador decimal). */
export function parseTyped(raw: string, sep: DecimalSep = ",", allowNegative = false): number | null {
  const cleaned = raw.replace(sep === "," ? /[^\d,]/g : /[^\d.]/g, "");
  if (cleaned.split(sep).length > 2) return null;
  const n = parseFloat(sep === "," ? cleaned.replace(",", ".") : cleaned);
  if (!Number.isFinite(n)) return 0;
  const signed = allowNegative && startsNegative(raw) ? -n : n;
  return Math.min(Math.max(signed, allowNegative ? -1e12 : 0), 1e12);
}

/** Moneda sugerida según la región del navegador (p. ej. «es-PR» → USD, «es-CR» → CRC). */
const REGION_CURRENCY: Record<string, BaseCurrency> = {
  PR: "USD", US: "USD", CR: "CRC", MX: "MXN", CO: "COP", CL: "CLP", PE: "PEN", AR: "ARS",
  ES: "EUR", DE: "EUR", FR: "EUR", IT: "EUR", PT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", IE: "EUR", FI: "EUR", GR: "EUR",
  SK: "EUR", SI: "EUR", EE: "EUR", LV: "EUR", LT: "EUR", LU: "EUR", MT: "EUR", CY: "EUR", HR: "EUR",
};

export function suggestCurrency(langs: readonly string[]): BaseCurrency {
  for (const tag of langs) {
    // La región es la subetiqueta de 2 letras después del idioma: «es-PR», «en-US», «es-419» no cuenta.
    const region = tag.split(/[-_]/).slice(1).find((p) => /^[A-Za-z]{2}$/.test(p))?.toUpperCase();
    if (region && REGION_CURRENCY[region]) return REGION_CURRENCY[region]!;
  }
  return "USD";
}
