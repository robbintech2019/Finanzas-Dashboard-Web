import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Budget } from "./shared/schema";
import { CURRENCIES } from "./shared/schema";
import { baseCurrency, resolveViewCurrency, type Currency, type Period } from "./shared/calc";
import { setNumberLocale } from "./shared/format";

export interface OfficialRate {
  compra: number;
  venta: number;
  fecha: string;
  fuente: string;
}

/** "auth" = la sesión venció: se conservan los cambios pendientes hasta volver a entrar. */
export type SaveStatus = "loading" | "idle" | "saving" | "saved" | "error" | "conflict" | "invalid" | "fatal" | "auth";

interface View {
  period: Period;
  currency: Currency;
}
interface Ctx {
  budget: Budget | null;
  status: SaveStatus;
  errorMessage: string;
  update: (fn: (b: Budget) => Budget) => void;
  reload: () => void;
  /** Después de volver a entrar: envía los cambios pendientes o vuelve a cargar. */
  retry: () => void;
  officialRate: OfficialRate | null;
  rateStatus: "loading" | "ok" | "error";
  view: View;
  setView: (v: Partial<View>) => void;
}

const StoreCtx = createContext<Ctx | null>(null);
export const useStore = () => {
  const c = useContext(StoreCtx);
  if (!c) throw new Error("useStore fuera de StoreProvider");
  return c;
};
export const useBudget = () => {
  const { budget } = useStore();
  if (!budget) throw new Error("Presupuesto no cargado");
  return budget;
};

const VIEW_KEY = "pf-view";
/** Vista guardada en el navegador. `currency: null` = nunca se eligió (se usa la moneda principal). */
type StoredView = { period: Period; currency: Currency | null };
const loadView = (): StoredView => {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}");
    const cur = (CURRENCIES as readonly string[]).includes(v.currency) ? (v.currency as Currency) : null;
    return {
      period: v.period === "biweekly" ? "biweekly" : "monthly",
      currency: cur,
    };
  } catch {
    return { period: "monthly", currency: null };
  }
};

/** El asistente inicial fija la vista en la moneda elegida (borra una vista vieja de otra moneda). */
export function saveViewCurrency(currency: Currency) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ ...loadView(), currency }));
  } catch {
    /* almacenamiento no disponible */
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [budget, setBudget] = useState<Budget | null>(null);
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [storedView, setViewState] = useState<StoredView>(loadView);

  const version = useRef(0);
  const dirty = useRef(false);
  const latest = useRef<Budget | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const invalidRef = useRef(false);
  /** Sesión vencida: no se intenta guardar hasta volver a entrar. */
  const authRef = useRef(false);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const b = await fetch("/api/budget");
      if (b.status === 401) {
        authRef.current = true;
        setStatus("auth");
        return;
      }
      if (!b.ok) {
        const j = (await b.json().catch(() => ({}))) as { error?: string };
        setErrorMessage(j.error ?? `Error ${b.status}`);
        setStatus("fatal");
        return;
      }
      const j = (await b.json()) as { budget: Budget; version: number };
      version.current = j.version;
      latest.current = j.budget;
      dirty.current = false;
      blocked.current = false;
      invalidRef.current = false;
      setBudget(j.budget);
      setStatus("idle");
    } catch {
      setErrorMessage("Sin conexión con el servidor");
      setStatus("fatal");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const sync = async () => {
      if (document.visibilityState !== "visible" || dirty.current || inFlight.current || blocked.current || invalidRef.current || !latest.current) return;
      try {
        const res = await fetch("/api/budget");
        if (res.status === 401) {
          authRef.current = true;
          setStatus("auth");
          return;
        }
        if (!res.ok) return;
        const j = (await res.json()) as { budget: Budget; version: number };
        if (j.version > version.current && !dirty.current && !inFlight.current) {
          version.current = j.version;
          latest.current = j.budget;
          setBudget(j.budget);
        }
      } catch {
        /* sin red: mantenemos la copia actual */
      }
    };
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  const flush = useCallback(async (keepalive = false) => {
    if (!dirty.current || !latest.current || inFlight.current || authRef.current) return;
    inFlight.current = true;
    dirty.current = false;
    setStatus("saving");
    try {
      const body = JSON.stringify({ baseVersion: version.current, budget: latest.current });
      const res = await fetch("/api/budget", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: keepalive && body.length < 60_000,
      });
      if (res.status === 401) {
        // Sesión vencida: los cambios siguen pendientes y se envían al volver a entrar.
        dirty.current = true;
        authRef.current = true;
        setStatus("auth");
      } else if (res.status === 409) {
        blocked.current = true;
        setStatus("conflict");
      } else if (res.status === 400 || res.status === 413) {
        invalidRef.current = true;
        setStatus("invalid");
      } else if (!res.ok) {
        dirty.current = true;
        setStatus("error");
      } else {
        version.current = ((await res.json()) as { version: number }).version;
        setStatus(dirty.current ? "saving" : "saved");
      }
    } catch {
      dirty.current = true;
      setStatus("error");
    } finally {
      inFlight.current = false;
      if (dirty.current && !blocked.current && !invalidRef.current && !authRef.current) schedule();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const schedule = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
  }, [flush]);

  const update = useCallback(
    (fn: (b: Budget) => Budget) => {
      setBudget((prev) => {
        if (!prev) return prev;
        const next = fn(prev);
        latest.current = next;
        dirty.current = true;
        invalidRef.current = false;
        return next;
      });
      setStatus((s) => (s === "conflict" || s === "fatal" || s === "auth" ? s : "saving"));
      schedule();
    },
    [schedule],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        window.clearTimeout(timer.current);
        void flush(true);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flush]);

  const setView = useCallback((v: Partial<StoredView>) => {
    setViewState((prev) => {
      const next = { ...prev, ...v };
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(next));
      } catch {
        /* almacenamiento no disponible */
      }
      return next;
    });
  }, []);

  const [officialRate, setOfficialRate] = useState<OfficialRate | null>(null);
  const [rateStatus, setRateStatus] = useState<"loading" | "ok" | "error">("loading");
  // El tipo de cambio oficial (BCCR) solo aplica cuando la moneda principal es CRC.
  const usesOfficialRate = budget !== null && baseCurrency(budget) === "CRC";
  useEffect(() => {
    if (!usesOfficialRate) return;
    let alive = true;
    fetch("/api/exchange-rate")
      .then((r) => (r.ok ? (r.json() as Promise<OfficialRate>) : Promise.reject(new Error("rate"))))
      .then((j) => {
        if (!alive) return;
        setOfficialRate(j);
        setRateStatus("ok");
      })
      .catch(() => alive && setRateStatus("error"));
    return () => {
      alive = false;
    };
  }, [usesOfficialRate]);
  useEffect(() => {
    if (!budget || !officialRate || budget.exchangeAuto === false || baseCurrency(budget) !== "CRC") return;
    if (budget.exchangeRate === officialRate.venta && budget.exchangeDate === officialRate.fecha) return;
    update((b) => ({ ...b, exchangeAuto: true, exchangeRate: officialRate.venta, exchangeDate: officialRate.fecha }));
  }, [budget, officialRate, update]);

  // El formato de números (1,234.56 o 1.234,56) sigue a la moneda principal; se fija antes de pintar las páginas.
  if (budget) setNumberLocale(baseCurrency(budget));

  const view = useMemo<View>(
    () => ({ period: storedView.period, currency: resolveViewCurrency(storedView.currency, budget ? baseCurrency(budget) : "CRC") }),
    [storedView, budget],
  );

  const retry = useCallback(() => {
    authRef.current = false;
    if (dirty.current && latest.current) {
      setStatus("saving");
      void flush();
    } else {
      void load();
    }
  }, [flush, load]);

  const value = useMemo<Ctx>(
    () => ({ budget, status, errorMessage, update, reload: load, retry, officialRate, rateStatus, view, setView }),
    [budget, status, errorMessage, update, load, retry, officialRate, rateStatus, view, setView],
  );
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}
