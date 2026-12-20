import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, ChevronDown, ChevronUp, CreditCard, PiggyBank, ReceiptText, Wallet } from "lucide-react";
import { baseCurrency, debtBalance, debtKind, debtsWithoutPayment, emergencyCoverage, hasAssets, localToday, monthOf, monthProgress, monthSpending, monthsToPayoff, netWorth, nextPayday, profileKind, secondaryCurrency, spendingHighlights, toDisplay, totals, variableIncome, type Currency, type MonthSpending } from "@/shared/calc";
import { formatNextPayday, money, months, numberLocale, oneDecimal, percent } from "@/shared/format";
import { CardTitle, Chip, E_OUT, E_P4, E_INOUT, MCard, Magnetic, ViewHead, cardV, rowV, useCountUp } from "@/components/ui/fy";
import { useBudget, useStore } from "@/store";
import { GettingStarted } from "@/components/GettingStarted";

type Kind = "ess" | "debt" | "sav" | "lux";
const KIND_CLASS: Record<Kind, string> = {
  ess: "bg-[var(--fy-strong)]",
  debt: "bg-[var(--fy-rose)]",
  sav: "bg-[var(--fy-mid)]",
  lux: "bg-[var(--fy-400)]",
};
const KIND_LABEL: Record<Kind, string> = { ess: "Esenciales", debt: "Deudas", sav: "Ahorro del mes", lux: "Lujos" };

function Money({ value, cur }: { value: number; cur: Currency }) {
  const v = useCountUp(value);
  return <>{money(v, cur)}</>;
}

function StatCard({
  title,
  value,
  cur,
  note,
  chip,
  hero,
  bad,
  empty,
  area,
  onOpen,
}: {
  title: string;
  value: number;
  cur: Currency;
  note: string;
  chip?: { text: string; down?: boolean };
  hero?: boolean;
  bad?: boolean;
  /** Sin datos para calcular: muestra «—» en lugar del monto. */
  empty?: boolean;
  area: string;
  onOpen: () => void;
}) {
  return (
    <MCard as="article" area={area} lift className={`flex min-h-[150px] flex-col xl:min-h-[164px] ${hero ? "fy-hero" : ""}`}>
      <div className="flex items-start justify-between gap-2.5">
        <h2 className="text-[14.5px] font-medium tracking-[-0.015em] sm:text-[16.5px]">{title}</h2>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Abrir detalle de ${title}`}
          className={`fy-focus grid h-[30px] w-[30px] flex-none place-items-center rounded-full transition-[transform,background-color,color] duration-300 [transition-timing-function:cubic-bezier(.22,1,.36,1)] hover:rotate-45 sm:h-[38px] sm:w-[38px] ${
            hero ? "bg-[var(--fy-ontint)] text-[var(--fy-950)] hover:bg-[var(--fy-400)]" : "shadow-[inset_0_0_0_1.5px_currentColor] hover:bg-foreground hover:text-card"
          }`}
        >
          <ArrowUpRight className="h-4 w-4 sm:h-5 sm:w-5" />
        </button>
      </div>
      <p className={`num mt-auto mb-2 truncate pt-3 text-[20px] leading-none font-semibold tracking-[-0.03em] min-[420px]:text-[26px] sm:text-[30px] xl:text-[32px] ${bad ? "text-[var(--fy-rose)]" : ""}`}>
        {empty ? <span className="text-muted-foreground">—</span> : <Money value={value} cur={cur} />}
      </p>
      <p className={`flex items-center gap-2 text-[11.5px] sm:text-[13px] ${hero ? "text-white/75" : "text-muted-foreground"}`}>
        {chip ? (
          <span className={`inline-flex items-center gap-px rounded-[5px] px-1 text-[10.5px] leading-4 shadow-[inset_0_0_0_1px_currentColor] ${bad ? "text-[var(--fy-rose)]" : ""}`}>
            {chip.text}
            {chip.down ? <ChevronDown className="h-2.5 w-2.5" strokeWidth={2.6} /> : <ChevronUp className="h-2.5 w-2.5" strokeWidth={2.6} />}
          </span>
        ) : null}
        {note}
      </p>
    </MCard>
  );
}

interface BarRow {
  key: string;
  name: string;
  monthly: number;
  kind: Kind;
}

function BarsCard({ rows, net, show, cur }: { rows: BarRow[]; net: number; show: (crc: number) => number; cur: Currency }) {
  const cardRef = useRef<HTMLElement | null>(null);
  const barRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [sel, setSel] = useState(0);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [ready, setReady] = useState(false);
  const id = useId();
  const max = Math.max(...rows.map((r) => r.monthly), 1);
  const SLOTS = 7;
  const PLACEHOLDER = [60, 86, 74, 96, 95, 70, 85];
  const empty = rows.length === 0;

  useLayoutEffect(() => {
    const place = () => {
      const c = cardRef.current;
      const b = barRefs.current[sel];
      const t = tipRef.current;
      if (!c || !b || !t) return;
      const cr = c.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const x = br.left + br.width / 2 - cr.left - t.offsetWidth / 2;
      setPos({ x: Math.min(Math.max(x, 4), cr.width - t.offsetWidth - 4), y: br.top - cr.top - t.offsetHeight - 12 });
    };
    place();
    const c = cardRef.current;
    if (!c) return;
    const ro = new ResizeObserver(place);
    ro.observe(c);
    return () => ro.disconnect();
  }, [sel, ready, rows]);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 950);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (sel >= rows.length) setSel(0);
  }, [rows.length, sel]);

  const cur0 = rows[sel];
  return (
    <motion.section
      ref={(el: HTMLElement | null) => {
        cardRef.current = el;
      }}
      variants={cardV}
      style={{ gridArea: "an" }}
      aria-labelledby={`${id}-h`}
      className="relative flex min-w-0 flex-col rounded-[20px] bg-card p-[18px] shadow-[var(--fy-shadow)] sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <CardTitle id={`${id}-h`}>Mayores rubros del presupuesto</CardTitle>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <li key={k} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${KIND_CLASS[k]}`} />
              {KIND_LABEL[k]}
            </li>
          ))}
        </ul>
      </div>
      <p className="sr-only">Los siete rubros con mayor monto del periodo. Las barras con rayas son espacios vacíos hasta que registres datos.</p>
      <ol className="mt-11 grid min-h-[170px] flex-1 grid-cols-7 gap-2 sm:gap-3 xl:min-h-[150px]">
        {Array.from({ length: SLOTS }, (_, i) => {
          const r = rows[i];
          const h = r ? Math.max(18, Math.round((r.monthly / max) * 100)) : (PLACEHOLDER[i] ?? 60);
          return (
            <li key={r?.key ?? `ph-${i}`} className="grid min-w-0 grid-rows-[1fr_auto] gap-2.5">
              <button
                ref={(el) => {
                  barRefs.current[i] = el;
                }}
                type="button"
                disabled={!r}
                aria-label={r ? `${r.name}: ${money(show(r.monthly), cur)}` : "Espacio vacío"}
                aria-pressed={r ? sel === i : undefined}
                onPointerEnter={() => r && setSel(i)}
                onFocus={() => r && setSel(i)}
                onClick={() => r && setSel(i)}
                style={{ height: `${h}%` }}
                className="fy-focus relative min-h-10 w-full self-end overflow-hidden rounded-full [-webkit-tap-highlight-color:transparent] disabled:cursor-default"
              >
                <motion.span
                  initial={{ y: "101%" }}
                  animate={{ y: "0%" }}
                  transition={{ duration: 1, ease: E_P4, delay: 0.55 + i * 0.07 }}
                  className={`absolute inset-0 rounded-[inherit] transition-[filter] hover:brightness-110 ${r ? KIND_CLASS[r.kind] : "fy-hatch"}`}
                />
              </button>
              <span aria-hidden="true" title={r?.name} className={`truncate text-center text-[11px] sm:text-xs ${r && sel === i ? "font-semibold text-foreground" : "text-[var(--fy-faint)]"}`}>
                {r ? r.name || "Sin nombre" : "·"}
              </span>
            </li>
          );
        })}
      </ol>
      {empty ? <p className="mt-3 text-center text-[13px] text-[var(--fy-faint)]">Aún sin datos: registra tus rubros en Presupuesto.</p> : null}
      {cur0 ? (
        <motion.div
          ref={tipRef}
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ x: pos.x, y: pos.y, opacity: ready ? 1 : 0, scale: ready ? 1 : 0.8 }}
          transition={{ x: { duration: 0.45, ease: E_OUT }, y: { duration: 0.45, ease: E_OUT }, opacity: { duration: 0.3 }, scale: { type: "spring", bounce: 0, duration: 0.45 } }}
          className="fy-stem pointer-events-none absolute top-0 left-0 z-[2] max-w-[90%] rounded-[7px] bg-card px-2 py-[3px] text-[11px] font-semibold whitespace-nowrap shadow-[0_0_0_1px_var(--border),0_6px_16px_-8px_rgb(8_14_22/0.35)]"
        >
          {cur0.name} · {money(show(cur0.monthly), cur)}
          {net > 0 ? ` · ${percent(cur0.monthly / net)}` : ""}
        </motion.div>
      ) : null}
    </motion.section>
  );
}

interface Seg {
  key: string;
  label: string;
  value: number;
  stroke: string;
  swatch: string;
}

function Gauge({ segs, center, caption }: { segs: Seg[]; center: number; caption: string }) {
  const raw = useId();
  const pid = `fy-hatch-${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const base = segs.reduce((a, s) => a + s.value, 0);
  const pct = useCountUp(center, { duration: 1.3, delay: 0.5 });
  let at = 0;
  const arcs = segs.map((s) => {
    const len = base > 0 ? (s.value / base) * 100 : 0;
    const a = { ...s, len, off: -at };
    at += len;
    return a;
  });
  const D = "M32 120a98 98 0 0 1 196 0";
  return (
    <div className="relative mx-auto mt-3 grid w-full max-w-[290px] flex-1 place-items-end">
      <svg viewBox="0 0 260 142" className="h-auto w-full overflow-visible" aria-hidden="true">
        <defs>
          <pattern id={pid} patternUnits="userSpaceOnUse" width="8" height="8">
            <rect width="8" height="8" style={{ fill: "var(--card)" }} />
            <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style={{ stroke: "var(--fy-hatch)", strokeWidth: 2 }} />
          </pattern>
        </defs>
        <path d={D} pathLength={100} fill="none" strokeWidth={44} strokeLinecap="round" style={{ stroke: "var(--muted)" }} />
        {[...arcs].reverse().map((s, i) => (
          <motion.path
            key={s.key}
            d={D}
            pathLength={100}
            fill="none"
            strokeWidth={44}
            strokeLinecap="round"
            style={{ stroke: s.stroke === "hatch" ? `url(#${pid})` : s.stroke }}
            initial={{ strokeDasharray: "0 100", strokeDashoffset: 0, opacity: 0 }}
            animate={{ strokeDasharray: `${s.len} 100`, strokeDashoffset: s.off, opacity: s.len < 0.5 ? 0 : 1 }}
            transition={{ duration: 1.3, ease: E_INOUT, delay: 0.45 + (arcs.length - 1 - i) * 0.08 }}
          />
        ))}
      </svg>
      <p className="absolute inset-x-0 bottom-0 grid justify-items-center">
        <span className="num text-[40px] leading-none font-semibold tracking-[-0.05em] xl:text-[44px]">{Math.round(pct)}%</span>
        <span className="mt-1 text-[13px] text-muted-foreground">{caption}</span>
      </p>
    </div>
  );
}

const monthName = new Intl.DateTimeFormat("es-CR", { month: "long", timeZone: "UTC" });

/** Barra de gasto: llena en rosa si se pasó; `mark` (0–1) dibuja la raya de «hoy». */
function SpendBar({ ratio, label, valueText, mark, thick }: { ratio: number | null; label: string; valueText: string; mark?: number; thick?: boolean }) {
  const fill = ratio === null ? 1 : Math.min(ratio, 1);
  const over = ratio === null || ratio > 1;
  const pct = ratio === null ? 100 : Math.round(ratio * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(pct, 100)}
      aria-valuetext={valueText}
      className={`relative ${thick ? "mt-3 h-2.5" : "mt-1.5 h-1.5"}`}
    >
      <div className="absolute inset-0 overflow-hidden rounded-full bg-border">
        <motion.div
          className="h-full origin-left rounded-full"
          style={{ background: over ? "var(--fy-rose)" : "var(--fy-700)" }}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: fill }}
          transition={{ duration: 0.9, ease: E_OUT, delay: 0.5 }}
        />
      </div>
      {mark !== undefined ? <span aria-hidden="true" className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${mark * 100}%` }} /> : null}
    </div>
  );
}

function SpendCard({ sp, today, show, go }: { sp: MonthSpending; today: string; show: (crc: number) => string; go: (p: string) => void }) {
  const mes = monthName.format(new Date(`${monthOf(today)}-01T00:00:00Z`));
  const day = Number(today.slice(8, 10));
  const progress = monthProgress(today);
  const days = Math.round(day / progress);
  const has = sp.count > 0 || sp.debtPaid > 0;
  const ratio = sp.budget > 0 ? sp.spent / sp.budget : null;
  const over = sp.remaining < 0;
  const lines = spendingHighlights(sp);
  const pctOf = (r: number | null) => (r === null ? "sin presupuesto" : `${Math.round(r * 100)} %`);

  return (
    <MCard area="gm" className="flex flex-col" label={`Gastado en ${mes}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <CardTitle>Gastado en {mes}</CardTitle>
          <p className="mt-1 text-[12.5px] text-[var(--fy-faint)]">Lo anotado en Gastos frente a tu presupuesto</p>
        </div>
        <Chip icon={ReceiptText} onClick={() => go("gastos")}>
          {has ? "Ver gastos" : "Anotar gasto"}
        </Chip>
      </div>

      {!has ? (
        <p className="mt-5 text-[13.5px] text-[var(--fy-faint)]">
          Aún no anotas gastos este mes{sp.budget > 0 ? ` (tu presupuesto es de ${show(sp.budget)})` : ""}. Anota lo que gastas y aquí verás cuánto llevas y qué rubros se acercan a su límite.
        </p>
      ) : (
        <div className="mt-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:gap-8">
          <div className="min-w-0">
            <p className="num truncate text-[30px] leading-none font-semibold tracking-[-0.03em] xl:text-[32px]">{show(sp.spent)}</p>
            <p className="mt-1.5 text-[13px] text-muted-foreground">de {show(sp.budget)} presupuestado este mes</p>
            <SpendBar
              thick
              ratio={ratio}
              mark={progress}
              label={`Gastado en ${mes} frente al presupuesto`}
              valueText={`${pctOf(ratio)} del presupuesto gastado; ha pasado el ${Math.round(progress * 100)} % del mes`}
            />
            <p className={`mt-3 text-[14px] font-medium ${over ? "text-[var(--fy-rose)]" : ""}`}>
              {over ? `Te pasaste por ${show(-sp.remaining)}` : `Te quedan ${show(sp.remaining)}`}
            </p>
            <p className="mt-1 text-xs text-[var(--fy-faint)]">
              Día {day} de {days}. La raya marca cuánto del mes ha pasado.
            </p>
          </div>
          <div className="min-w-0">
            <h3 className="text-[13px] font-medium text-muted-foreground">Rubros a vigilar</h3>
            <ul className="mt-2 grid gap-3">
              {lines.map((l) => (
                <li key={l.key} className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3 text-[14px]">
                    <span className="truncate font-medium" title={l.name}>
                      {l.name}
                    </span>
                    <span className={`num flex-none text-[13px] ${l.over ? "font-medium text-[var(--fy-rose)]" : "text-muted-foreground"}`}>
                      {show(l.spent)}
                      {l.budget > 0 ? ` de ${show(l.budget)}` : " · sin presupuesto"}
                    </span>
                  </div>
                  <SpendBar ratio={l.ratio} label={l.name} valueText={l.over ? `${pctOf(l.ratio)}, te pasaste` : pctOf(l.ratio)} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </MCard>
  );
}

function CashCard({ available, savings, liquid, count, show, go }: { available: number; savings: number; liquid: number; count: number; show: (crc: number) => string; go: (p: string) => void }) {
  const has = count > 0 || liquid > 0;
  return (
    <MCard area="ca" className="flex flex-col" label="Tu dinero actual">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <CardTitle>Tu dinero actual</CardTitle>
          <p className="mt-1 text-[12.5px] text-[var(--fy-faint)]">Efectivo, cuentas del día a día y ahorros</p>
        </div>
        <Chip icon={PiggyBank} onClick={() => go("ahorros")}>
          {has ? "Ver cuentas" : "Anotar dinero"}
        </Chip>
      </div>

      {!has ? (
        <p className="mt-4 text-[13.5px] text-[var(--fy-faint)]">
          Aún no has anotado cuánto dinero tienes hoy. Registra tu efectivo, cuentas del día a día y ahorros para verlo aquí.
        </p>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="min-w-0 rounded-2xl bg-muted px-3.5 py-3">
            <p className="text-xs text-muted-foreground">Total en dinero</p>
            <p className="num mt-1 truncate text-[22px] leading-none font-semibold tracking-[-0.02em]">{show(liquid)}</p>
          </div>
          <div className="min-w-0 rounded-2xl bg-muted px-3.5 py-3">
            <p className="text-xs text-muted-foreground">Disponible hoy</p>
            <p className="num mt-1 truncate text-[22px] leading-none font-semibold tracking-[-0.02em]">{show(available)}</p>
          </div>
          <div className="min-w-0 rounded-2xl bg-muted px-3.5 py-3">
            <p className="text-xs text-muted-foreground">Ahorrado</p>
            <p className="num mt-1 truncate text-[22px] leading-none font-semibold tracking-[-0.02em]">{show(savings)}</p>
          </div>
        </div>
      )}
    </MCard>
  );
}

export function Resumen({ go }: { go: (p: string) => void }) {
  const b = useBudget();
  const { view } = useStore();
  const t = totals(b);
  const nw = netWorth(b);
  const nwKnown = hasAssets(nw);
  const cov = emergencyCoverage(b);
  const baseCur = baseCurrency(b);
  const secCur = secondaryCurrency(baseCur);
  const cur = view.currency === baseCur || view.currency === secCur ? view.currency : baseCur;
  const D = (amt: number, periodic = true) => toDisplay(amt, periodic ? view.period : "monthly", cur, b.exchangeRate, baseCur);
  const periodo = view.period === "monthly" ? "mensual" : "quincenal";
  const over = t.balance < 0;
  const first = b.profile.name.trim().split(/\s+/)[0];
  const free = Math.max(t.balance, 0);

  const rows: BarRow[] = [
    ...b.essentials.map((i) => ({ key: i.id, name: i.name || "Sin nombre", monthly: i.monthly, kind: "ess" as const })),
    ...b.debts.filter((d) => !(debtKind(d) === "card" && d.payInFull)).map((d) => ({ key: d.id, name: d.name || "Deuda", monthly: d.payment, kind: "debt" as const })),
    ...b.savings.map((i) => ({ key: i.id, name: i.name || "Sin nombre", monthly: i.monthly, kind: "sav" as const })),
    ...b.luxuries.map((i) => ({ key: i.id, name: i.name || "Sin nombre", monthly: i.monthly, kind: "lux" as const })),
  ]
    .filter((r) => r.monthly > 0)
    .sort((a, c) => c.monthly - a.monthly)
    .slice(0, 7);

  const segs: Seg[] = [
    { key: "ess", label: "Esenciales", value: t.essentials, stroke: "var(--fy-strong)", swatch: "bg-[var(--fy-strong)]" },
    { key: "debt", label: "Deudas", value: t.debts, stroke: "var(--fy-rose)", swatch: "bg-[var(--fy-rose)]" },
    { key: "sav", label: "Ahorro del mes", value: t.savings, stroke: "var(--fy-mid)", swatch: "bg-[var(--fy-mid)]" },
    { key: "lux", label: "Lujos", value: t.luxuries, stroke: "var(--fy-400)", swatch: "bg-[var(--fy-400)]" },
    { key: "free", label: "Disponible", value: free, stroke: "hatch", swatch: "fy-sw-hatch" },
  ];
  const assignedPct = t.net > 0 ? Math.round((t.spent / t.net) * 100) : 0;

  const priority = b.debts
    .filter((d) => !(debtKind(d) === "card" && d.payInFull) && debtBalance(d, b.exchangeRate) > 0)
    .sort((x, y) => y.rate - x.rate)[0];
  const unpaid = debtsWithoutPayment(b).length;
  const hasItems = b.essentials.length + b.savings.length + b.luxuries.length + b.debts.length > 0;
  const next =
    t.net === 0 && profileKind(b) !== "salaried" && variableIncome(b, monthOf(localToday())).source === "history"
      ? { title: `Tu ingreso variable estimado es ${money(0, baseCur)}`, detail: b.incomeBasis === "lowest" ? `Al menos uno de tus últimos meses quedó en ${money(0, baseCur)}. Anota lo que recibiste o cambia la base a Promedio.` : "Anota lo que recibiste en los últimos meses para que el resumen calcule tu presupuesto.", cta: "Ir a ingresos variables", to: "presupuesto" }
      : t.net === 0
      ? { title: "Registra tus ingresos", detail: "Con lo que ganas cada periodo, el resumen puede calcular todo lo demás.", cta: "Ir a Presupuesto", to: "presupuesto" }
      : !hasItems
        ? { title: "Añade tus gastos", detail: "Agrega tus esenciales, tu ahorro del mes y tus lujos para ver a dónde va tu dinero.", cta: "Ir a Presupuesto", to: "presupuesto" }
        : over
          ? { title: "Estás gastando más de lo que entra", detail: `Te pasas por ${money(D(-t.balance), cur)} este periodo. Baja algún rubro hasta que el balance sea cero o positivo.`, cta: "Ajustar presupuesto", to: "presupuesto" }
          : unpaid > 0
            ? {
                title: unpaid === 1 ? "1 deuda sin pago mensual" : `${unpaid} deudas sin pago mensual`,
                detail:
                  unpaid === 1
                    ? "Tiene saldo, pero sin una cuota no entra en tu presupuesto ni en el reparto. Escribe cuánto pagas al mes."
                    : "Tienen saldo, pero sin una cuota no entran en tu presupuesto ni en el reparto. Escribe cuánto pagas al mes en cada una.",
                cta: "Ir a Deudas",
                to: "deudas",
              }
          : priority
            ? { title: `Pagar primero: ${priority.name || "tu deuda con mayor tasa"}`, detail: `Es la de mayor tasa (${priority.rate.toLocaleString(numberLocale())}% anual): pagarla antes reduce los intereses. Saldo ${money(D(priority.balance, false), cur)}.`, cta: "Ver deudas", to: "deudas" }
            : cov === null || cov < 3
              ? { title: "Construye tu colchón de emergencia", detail: cov === null ? "Aún no anotas lo que ya tienes ahorrado. La meta es cubrir de 3 a 6 meses de gastos obligatorios." : `Hoy cubres ${oneDecimal(cov)} meses. La meta es de 3 a 6.`, cta: "Ver ahorros", to: "ahorros" }
              : { title: "Vas en orden", detail: "Sin deudas con saldo y con colchón suficiente. Revisa tu presupuesto de vez en cuando.", cta: "Revisar presupuesto", to: "presupuesto" };

  const rule: { label: string; detail: string; actual: number; goal: string; ok: boolean }[] = [
    { label: "Necesidades", detail: "Esenciales y deudas", actual: t.pct.essentials + t.pct.debts, goal: "hasta 50%", ok: t.pct.essentials + t.pct.debts <= 0.5 },
    { label: "Gustos", detail: "Lujos", actual: t.pct.luxuries, goal: "hasta 30%", ok: t.pct.luxuries <= 0.3 },
    { label: "Ahorro", detail: "Ahorro del mes en tu presupuesto", actual: t.pct.savings, goal: "al menos 20%", ok: t.pct.savings >= 0.2 },
  ];

  const covTenths = useCountUp(cov === null ? 0 : Math.round(cov * 10));
  const today = localToday();
  const sp = monthSpending(b, monthOf(today));
  const nextPay = nextPayday(b.income.payDays, today);

  return (
    <>
      <ViewHead title={first ? `Hola, ${first}` : "Resumen"} sub={`Tu plan ${periodo}: todo lo que entra, se asigna y se ahorra.`} id="fy-h-resumen">
        <Magnetic className="fy-primary" onClick={() => go("presupuesto")}>
          <Wallet className="h-5 w-5" />
          Editar presupuesto
        </Magnetic>
        <Magnetic className="fy-ghost" onClick={() => go("deudas")}>
          <CreditCard className="h-5 w-5" />
          Ver deudas
        </Magnetic>
      </ViewHead>

      <GettingStarted go={go} />

      <div className="fy-grid">
        <StatCard area="s1" hero title="Ingresos netos" value={D(t.net)} cur={cur} note={nextPay ? `Próximo: ${formatNextPayday(nextPay)}` : `Neto ${periodo}`} onOpen={() => go("presupuesto")} />
        <StatCard
          area="s2"
          title="Total asignado"
          value={D(t.spent)}
          cur={cur}
          chip={t.net > 0 ? { text: percent(t.spent / t.net) } : undefined}
          note={t.net > 0 ? "de tus ingresos" : "Sin ingresos aún"}
          onOpen={() => go("presupuesto")}
        />
        <StatCard
          area="s3"
          title="Balance"
          value={D(t.balance)}
          cur={cur}
          bad={over}
          chip={t.net > 0 ? { text: percent(Math.abs(t.balance) / t.net), down: over } : undefined}
          note={over ? "Estás sobreasignado" : t.net > 0 ? "libre este periodo" : "Sin ingresos aún"}
          onOpen={() => go("presupuesto")}
        />
        <StatCard
          area="s4"
          title="Patrimonio neto"
          value={D(nw.total, false)}
          cur={cur}
          empty={!nwKnown}
          bad={nwKnown && nw.total < 0}
          note={nwKnown ? "Lo que tienes menos lo que debes" : "Anota tu dinero actual y tus bienes"}
          onOpen={() => go("ahorros")}
        />

        <CashCard available={nw.available} savings={nw.savings} liquid={nw.liquid} count={b.accounts.length} show={(crc) => money(D(crc, false), cur)} go={go} />

        <BarsCard rows={rows} net={t.net} show={(crc) => D(crc)} cur={cur} />

        <SpendCard sp={sp} today={today} show={(crc) => money(D(crc, false), cur)} go={go} />

        <div className="fy-side">
          <MCard area="re" className="flex flex-col" label="Siguiente paso">
            <CardTitle>Siguiente paso</CardTitle>
            <p className="mt-1 text-[12.5px] text-[var(--fy-faint)]">Sugerido según tus datos</p>
            <p className="mt-5 text-[21px] leading-[1.15] font-semibold tracking-[-0.025em] text-[var(--fy-text)] xl:text-[22px]">{next.title}</p>
            <p className="mt-2 mb-5 text-[14px] text-muted-foreground">{next.detail}</p>
            <button type="button" onClick={() => go(next.to)} className="fy-primary fy-focus mt-auto inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full text-[15px] font-medium">
              <ArrowUpRight className="h-5 w-5" />
              {next.cta}
            </button>
          </MCard>

          <MCard area="pr" className="fy-grow flex flex-col" label="Deudas">
            <div className="flex items-center justify-between gap-3">
              <CardTitle>Deudas</CardTitle>
              <Chip icon={ArrowUpRight} onClick={() => go("deudas")}>
                Ver
              </Chip>
            </div>
            <ul className="fy-scroll mt-4 grid max-h-[380px] gap-3.5 overflow-y-auto overscroll-contain pr-1 xl:max-h-none">
              <AnimatePresence initial={false}>
                {b.debts.map((d, i) => {
                  const bal = debtBalance(d, b.exchangeRate);
                  const isFull = debtKind(d) === "card" && Boolean(d.payInFull);
                  const due = debtKind(d) === "card" && d.dueDay ? nextPayday([d.dueDay], today) : null;
                  return (
                    <motion.li key={d.id} layout="position" custom={i} variants={rowV} exit={{ opacity: 0, x: 18, transition: { duration: 0.2 } }} className="flex items-center gap-3.5">
                      <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-[var(--fy-rose-bg)] text-[var(--fy-rose)]">
                        <CreditCard className="h-[18px] w-[18px]" strokeWidth={1.9} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] leading-[1.3] font-medium">{d.name || (debtKind(d) === "card" ? "Tarjeta sin nombre" : "Deuda sin nombre")}</span>
                        <span className="block text-xs text-[var(--fy-faint)]">
                          Saldo {money(D(bal, false), cur)} · {isFull ? (due ? `De contado · vence ${formatNextPayday(due)}` : "De contado") : months(monthsToPayoff({ ...d, balance: bal }))}
                        </span>
                      </span>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
            {b.debts.length === 0 ? <p className="mt-3 text-[13.5px] text-[var(--fy-faint)]">Sin deudas registradas. Si tienes, agrégalas para ver cuánto tardas en saldarlas.</p> : null}
          </MCard>

          <motion.section variants={cardV} style={{ gridArea: "tr" }} aria-label="Colchón de emergencia" className="fy-swirl flex min-h-[200px] flex-col rounded-[20px] p-[18px] shadow-[var(--fy-shadow)] sm:p-5">
            <h2 className="text-[18px] font-medium tracking-[-0.02em]">Colchón de emergencia</h2>
            <p className="num mt-auto pt-3 text-center text-[40px] font-semibold tracking-[-0.02em] xl:text-[42px]">
              {cov === null ? "—" : `${oneDecimal(covTenths / 10)} meses`}
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-label="Avance hacia 6 meses de colchón" aria-valuemin={0} aria-valuemax={6} aria-valuenow={cov === null ? 0 : Math.min(cov, 6)}>
              <motion.div className="h-full origin-left rounded-full bg-[var(--fy-ontint)]" initial={{ scaleX: 0 }} animate={{ scaleX: cov === null ? 0 : Math.min(cov / 6, 1) }} transition={{ duration: 1, ease: E_OUT, delay: 0.6 }} />
            </div>
            <p className="mt-3 text-center text-xs text-white/70">Tu ahorro ÷ (esenciales + cuotas). Referencia: 3 a 6 meses.</p>
          </motion.section>
        </div>

        <MCard area="tm" label="Guía 50/30/20">
          <CardTitle>Tu reparto frente a la guía 50/30/20</CardTitle>
          <p className="mt-1 text-[13px] text-muted-foreground">Referencia común: 50% necesidades, 30% gustos y 20% ahorro, sobre tus ingresos netos.</p>
          {t.net > 0 && hasItems ? (
            <ul className="mt-4 grid gap-3">
              {rule.map((r) => (
                <li key={r.label} className="flex items-center gap-3.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">{r.label}</span>
                    <span className="block text-xs text-[var(--fy-faint)]">{r.detail} · referencia: {r.goal}</span>
                  </span>
                  <span className="num text-[15px] font-semibold">{percent(r.actual)}</span>
                  <span className={`flex-none rounded-md px-2 py-0.5 text-[11px] font-medium shadow-[inset_0_0_0_1px_currentColor] ${r.ok ? "bg-[var(--fy-soft)] text-[var(--fy-text)]" : "bg-[var(--fy-amber-bg)] text-[var(--fy-amber)]"}`}>{r.ok ? "En rango" : "Revisar"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-[13.5px] text-[var(--fy-faint)]">Registra tus ingresos y gastos en Presupuesto para compararte con la guía.</p>
          )}
        </MCard>

        <MCard area="pg" className="flex flex-col" label="Distribución de ingresos">
          <CardTitle>¿A dónde va tu dinero?</CardTitle>
          <Gauge segs={segs} center={assignedPct} caption="asignado" />
          <ul className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground">
            {segs.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-2">
                <span aria-hidden="true" className={`h-4 w-4 rounded-full ${s.swatch}`} />
                {s.label} {t.net > 0 ? percent(s.value / t.net) : ""}
              </li>
            ))}
          </ul>
        </MCard>
      </div>
    </>
  );
}
