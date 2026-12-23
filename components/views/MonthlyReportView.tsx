"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  ArrowDownRight,
  ChevronLeft,
  ChevronRight,
  Package,
  Search,
  X,
  ArrowUpRight,
  Banknote,
  Receipt,
  ShoppingCart,
  TrendingUp,
  Percent,
  Wallet,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "@/lib/i18n/context";
import { formatMoney, formatNumber, formatPercent, fromMs } from "@/lib/format";
import { Card } from "@/components/Card";
import type { AbcGroup, AbcRow, LostStatus, MonthPeriod, MonthReportData, MoverRow } from "@/lib/reports";
import { WhySection } from "./MonthlyWhy";
import { ProfitBreakdownCard } from "./MonthlyProfitBreakdown";

const PREVIEW_ROWS = 10;

function pct(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

function signed(text: string, v: number) {
  return v > 0 ? `+${text}` : text;
}

const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "",
  ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "o", қ: "k", ғ: "g", ҳ: "h",
};

/**
 * Lower-case, Cyrillic transliterated to Latin and Uzbek/Russian spelling variants folded,
 * so "odil", "Одил" and "ОДИЛ ФАРМ" all find each other.
 */
function normalizeSearch(text: string): string {
  let out = "";
  for (const ch of text.toLowerCase()) out += CYR[ch] ?? ch;
  return out
    .replace(/[ʻʼ'`’‘]/g, "")
    .replace(/kh/g, "x")
    .replace(/q/g, "k")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Every word of the query must appear somewhere in the name. */
function makeMatcher(query: string): ((name: string) => boolean) | null {
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return null;
  return (name) => {
    const n = normalizeSearch(name);
    return words.every((w) => n.includes(w));
  };
}

function filterBy<T>(rows: T[], match: ((name: string) => boolean) | null, name: (r: T) => string): T[] {
  return match ? rows.filter((r) => match(name(r))) : rows;
}

function SearchField({
  icon: Icon,
  value,
  onChange,
  placeholder,
}: {
  icon: LucideIcon;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const { t } = useLanguage();
  return (
    <label className="relative flex min-w-0 flex-1 items-center">
      <Icon size={16} className="pointer-events-none absolute left-3 text-ink-400" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full min-w-0 rounded-full bg-surface py-2.5 pl-9 pr-9 text-sm text-ink-900 outline-none ring-brand-500 placeholder:text-ink-400 focus:bg-white focus:ring-2 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t.monthly.clearSearch}
          className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-full text-ink-400 hover:bg-slate-200 hover:text-ink-900"
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
}

/** "(found / total)" while a search is active, "(total)" otherwise. */
function countLabel(shown: number, total: number, active: boolean) {
  return active ? `(${shown} / ${total})` : `(${total})`;
}

function ChangeBadge({ value, invert = false, text }: { value: number | null; invert?: boolean; text?: string }) {
  if (value === null || !Number.isFinite(value)) return null;
  const up = value > 0;
  const good = invert ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  const tone = value === 0 ? "bg-surface text-ink-500" : good ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700";
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>
      {value !== 0 && <Icon size={12} />}
      {text ?? signed(formatPercent(value), value)}
    </span>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  delta,
  deltaPct,
  deltaText,
  prevValue,
  suffix,
  prevLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  delta: string;
  deltaPct: number | null;
  deltaText?: string;
  prevValue: string;
  suffix?: string;
  prevLabel: string;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-3xl bg-white p-4 shadow-card sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-500">{label}</span>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-white">
          <Icon size={15} />
        </div>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">{value}</span>
        {suffix && <span className="text-sm font-medium text-ink-400">{suffix}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <ChangeBadge value={deltaPct} text={deltaText} />
        <span className="text-ink-500">{delta}</span>
      </div>
      <span className="text-xs text-ink-400">
        {prevLabel}: {prevValue}
        {suffix ? ` ${suffix}` : ""}
      </span>
    </div>
  );
}

type Column<T> = { header: string; right?: boolean; render: (row: T) => ReactNode };

/**
 * Table on sm+ screens (the first column flexes and truncates, numbers never wrap or get cut),
 * and a stacked card list on phones so nothing needs horizontal scrolling.
 */
function DataTable<T>({
  rows,
  columns,
  emptyText,
  rowKey,
  rowTitle,
  rowClass,
  preview = PREVIEW_ROWS,
}: {
  rows: T[];
  columns: Column<T>[];
  emptyText: string;
  rowKey: (row: T, i: number) => string;
  /** Full text for the first column's tooltip (it may be truncated). */
  rowTitle?: (row: T) => string;
  rowClass?: (row: T) => string;
  preview?: number;
}) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, preview);
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-ink-400">{emptyText}</p>;
  const [first, ...rest] = columns;
  return (
    <div>
      {/* sm+ : table */}
      <table className="hidden w-full text-sm sm:table">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-ink-400">
            <th className="pb-2 pr-2 font-medium">#</th>
            {columns.map((c) => (
              <th key={c.header} className={`pb-2 pl-3 font-medium ${c.right ? "whitespace-nowrap text-right" : ""}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface">
          {shown.map((r, i) => (
            <tr key={rowKey(r, i)} className={rowClass?.(r) ?? ""}>
              <td className="py-2.5 pr-2 align-top text-ink-400">{i + 1}</td>
              <td className="w-full max-w-0 py-2.5 pl-3 align-top font-medium text-ink-900" title={rowTitle?.(r)}>
                <div className="truncate">{first.render(r)}</div>
              </td>
              {rest.map((c) => (
                <td key={c.header} className="whitespace-nowrap py-2.5 pl-3 text-right align-top text-ink-700">
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {/* phones : stacked cards */}
      <ul className="divide-y divide-surface sm:hidden">
        {shown.map((r, i) => (
          <li key={rowKey(r, i)} className={`py-3 ${rowClass?.(r) ?? ""}`}>
            <div className="flex gap-2 text-sm font-medium text-ink-900">
              <span className="text-ink-400">{i + 1}</span>
              <div className="min-w-0 flex-1 break-words">{first.render(r)}</div>
            </div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 pl-5 text-xs">
              {rest.map((c) => (
                <div key={c.header} className="min-w-0">
                  <dt className="text-ink-400">{c.header}</dt>
                  <dd className="text-ink-700">{c.render(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>

      {rows.length > preview && (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="mt-3 rounded-full bg-surface px-4 py-2 text-xs font-semibold text-ink-500 hover:text-ink-900"
        >
          {expanded ? t.monthly.showLess : `${t.monthly.showAll} (${rows.length})`}
        </button>
      )}
    </div>
  );
}

type Tone = "rose" | "amber" | "slate" | "emerald";

const TONE: Record<Tone, { bar: string; chip: string; row: string; dot: string }> = {
  emerald: { bar: "border-emerald-500 bg-emerald-50", chip: "bg-emerald-500 text-white", row: "", dot: "bg-emerald-500" },
  rose: { bar: "border-rose-500 bg-rose-50", chip: "bg-rose-500 text-white", row: "", dot: "bg-rose-500" },
  amber: { bar: "border-amber-500 bg-amber-50", chip: "bg-amber-500 text-white", row: "", dot: "bg-amber-500" },
  slate: { bar: "border-slate-300 bg-slate-50", chip: "bg-slate-400 text-white", row: "", dot: "bg-slate-400" },
};

/** A coloured, labelled group of rows — "what to do" first, the rows underneath. */
function ActionGroup({
  tone,
  title,
  note,
  count,
  children,
}: {
  tone: Tone;
  title: string;
  note?: string;
  count: number;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section className="space-y-2">
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border-l-4 px-3 py-2 ${TONE[tone].bar}`}>
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink-900">{title}</p>
          {note && <p className="text-xs text-ink-500">{note}</p>}
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[tone].chip}`}>{count}</span>
      </div>
      <div className="px-1">{children}</div>
    </section>
  );
}

const ABC_BADGE: Record<AbcGroup, string> = {
  A: "bg-emerald-500 text-white",
  B: "bg-amber-500 text-white",
  C: "bg-slate-300 text-ink-700",
};
const ABC_TILE: Record<AbcGroup, string> = {
  A: "ring-emerald-500 bg-emerald-50",
  B: "ring-amber-500 bg-amber-50",
  C: "ring-slate-300 bg-slate-50",
};

function AbcCard({
  title,
  rows,
  money,
  match,
}: {
  title: string;
  rows: AbcRow[];
  money: (v: number) => string;
  match: ((name: string) => boolean) | null;
}) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const [filter, setFilter] = useState<AbcGroup | "all">("all");
  const total = rows.reduce((s, r) => s + r.revenue, 0);
  const summary = (["A", "B", "C"] as const).map((g) => {
    const items = rows.filter((r) => r.group === g);
    const revenue = items.reduce((s, r) => s + r.revenue, 0);
    return { g, count: items.length, revenue, share: total > 0 ? revenue / total : 0 };
  });
  const label: Record<AbcGroup, string> = { A: m.abcGroupA, B: m.abcGroupB, C: m.abcGroupC };
  const filtered = filterBy(filter === "all" ? rows : rows.filter((r) => r.group === filter), match, (r) => r.name);
  return (
    <Card title={title}>
      <div className="mb-4 grid grid-cols-3 gap-2">
        {summary.map((s) => (
          <button
            key={s.g}
            onClick={() => setFilter((f) => (f === s.g ? "all" : s.g))}
            className={`rounded-2xl p-3 text-left ring-2 transition ${
              filter === s.g ? ABC_TILE[s.g] : "bg-surface ring-transparent hover:ring-slate-200"
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className={`flex h-6 w-6 items-center justify-center rounded-lg text-xs font-bold ${ABC_BADGE[s.g]}`}>{s.g}</span>
              <span className="hidden truncate text-xs font-medium text-ink-500 sm:inline">{label[s.g].split(" — ")[1]}</span>
            </div>
            <p className="mt-2 text-lg font-bold text-ink-900">{formatPercent(s.share)}</p>
            <p className="text-xs text-ink-500">{m.abcItems.replace("{n}", formatNumber(s.count, locale))}</p>
            <p className="truncate text-xs text-ink-400">{money(s.revenue)}</p>
          </button>
        ))}
      </div>
      <DataTable
        key={filter}
        rows={filtered}
        emptyText={match ? m.notFound : t.common.noData}
        rowKey={(r, i) => r.name + i}
        rowTitle={(r) => r.name}
        rowClass={(r) => (r.group === "A" ? "bg-emerald-50/40" : "")}
        columns={[
          {
            header: m.name,
            render: (r) => (
              <span className="flex min-w-0 items-center gap-2">
                <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${ABC_BADGE[r.group]}`}>{r.group}</span>
                <span className="truncate">{r.name}</span>
              </span>
            ),
          },
          { header: `${m.revenue}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.revenue, locale) },
          { header: m.share, right: true, render: (r) => formatPercent(r.share) },
          { header: m.cumulative, right: true, render: (r) => formatPercent(r.cumulative) },
        ]}
      />
    </Card>
  );
}

/** A debt of 20 mln so'm or more (MoySklad stores sums ×100), or no payment for this many days, is urgent. */
const DEBT_CRITICAL = 20_000_000 * 100;
const DEBT_CRITICAL_DAYS = 45;
/** Leftovers below this are rounding, not a debt worth a call. */
const DEBT_TRIVIAL = 10_000 * 100;
/** Same as DEBT_FRESH_DAYS in lib/reports.ts (server-only, so it can't be imported here). */
const DEBT_FRESH_DAYS = 30;
/** Units sold per month that make an out-of-stock item urgent / important (same pace as the bot's alerts). */
const OOS_HIGH_QTY = 30;
const OOS_MID_QTY = 10;

/** "YYYY-MM" shifted by `delta` months. */
function shiftMonth(label: string, delta: number): string {
  const [y, mo] = label.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function MonthArrow({ href, label, dir }: { href: string | null; label: string; dir: "prev" | "next" }) {
  const Icon = dir === "prev" ? ChevronLeft : ChevronRight;
  const cls = "flex h-9 w-9 items-center justify-center rounded-full transition-colors";
  if (!href)
    return (
      <span aria-disabled="true" title={label} className={`${cls} cursor-not-allowed text-ink-400 opacity-40`}>
        <Icon size={18} />
      </span>
    );
  return (
    <Link href={href} prefetch={false} aria-label={label} title={label} className={`${cls} text-ink-500 hover:bg-brand-50 hover:text-brand-500`}>
      <Icon size={18} />
    </Link>
  );
}

export function MonthlyReportView({ data }: { data: MonthReportData }) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const money = (v: number) => `${formatMoney(v, locale)} ${t.common.sum}`;
  const signedMoney = (v: number) => signed(money(v), v);

  const monthName = (label: string) => {
    const [y, mo] = label.split("-").map(Number);
    return `${m.monthNames[mo - 1]} ${y}`;
  };
  const periodText = (p: MonthPeriod) => {
    const d1 = Number(p.start.slice(8, 10));
    const d2 = Number(p.end.slice(8, 10));
    return p.partial ? `${monthName(p.label)} (${d1}–${d2})` : monthName(p.label);
  };

  const { cur, prev } = data;
  const periodArrow = m.periodArrow.replace("{from}", periodText(data.baseline)).replace("{to}", periodText(data.current));

  const kpis: {
    icon: LucideIcon;
    label: string;
    value: string;
    prevValue: string;
    delta: string;
    deltaPct: number | null;
    deltaText?: string;
    suffix?: string;
  }[] = [
    {
      icon: TrendingUp,
      label: m.revenue,
      value: formatMoney(cur.revenue, locale),
      prevValue: formatMoney(prev.revenue, locale),
      suffix: t.common.sum,
      delta: signedMoney(cur.revenue - prev.revenue),
      deltaPct: pct(cur.revenue, prev.revenue),
    },
    {
      icon: Banknote,
      label: m.profit,
      value: formatMoney(cur.profit, locale),
      prevValue: formatMoney(prev.profit, locale),
      suffix: t.common.sum,
      delta: signedMoney(cur.profit - prev.profit),
      deltaPct: pct(cur.profit, prev.profit),
    },
    {
      icon: Percent,
      label: m.margin,
      value: formatPercent(cur.margin),
      prevValue: formatPercent(prev.margin),
      delta: "",
      deltaPct: cur.margin - prev.margin,
      deltaText: `${cur.margin - prev.margin > 0 ? "+" : ""}${((cur.margin - prev.margin) * 100).toFixed(1)} p.p.`,
    },
    {
      icon: ShoppingCart,
      label: m.orders,
      value: formatNumber(cur.orders, locale),
      prevValue: formatNumber(prev.orders, locale),
      delta: signed(formatNumber(cur.orders - prev.orders, locale), cur.orders - prev.orders),
      deltaPct: pct(cur.orders, prev.orders),
    },
    {
      icon: Receipt,
      label: m.avgCheck,
      value: formatMoney(cur.avgCheck, locale),
      prevValue: formatMoney(prev.avgCheck, locale),
      suffix: t.common.sum,
      delta: signedMoney(cur.avgCheck - prev.avgCheck),
      deltaPct: pct(cur.avgCheck, prev.avgCheck),
    },
    {
      icon: Wallet,
      label: m.payments,
      value: formatMoney(cur.payments, locale),
      prevValue: formatMoney(prev.payments, locale),
      suffix: t.common.sum,
      delta: signedMoney(cur.payments - prev.payments),
      deltaPct: pct(cur.payments, prev.payments),
    },
    {
      icon: Users,
      label: m.customers,
      value: formatNumber(cur.customers, locale),
      prevValue: formatNumber(prev.customers, locale),
      delta: signed(formatNumber(cur.customers - prev.customers, locale), cur.customers - prev.customers),
      deltaPct: pct(cur.customers, prev.customers),
    },
  ];

  const moverColumns: Column<MoverRow>[] = [
    { header: m.name, render: (r) => r.name },
    { header: `${m.curCol}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.cur, locale) },
    { header: `${m.prevCol}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prev, locale) },
    {
      header: m.changeCol,
      right: true,
      render: (r) => (
        <span className="inline-flex flex-col items-end gap-0.5 max-sm:items-start">
          <span className={`font-semibold ${r.change >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
            {signed(formatMoney(r.change, locale), r.change)}
          </span>
          <ChangeBadge value={r.changePct} />
        </span>
      ),
    },
  ];

  const [customerQuery, setCustomerQuery] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const custMatch = makeMatcher(customerQuery);
  const prodMatch = makeMatcher(productQuery);
  const byName = <T extends { name: string }>(rows: T[], match: typeof custMatch) => filterBy(rows, match, (r) => r.name);
  const lostCustomersF = byName(data.lostCustomers, custMatch);
  const unpaidF = byName(data.unpaidCustomers, custMatch);
  const lostProductsF = byName(data.lostProducts, prodMatch);
  const oosF = byName(data.outOfStockSold, prodMatch);

  const changesHint = m.changesHint.replace("{from}", periodText(data.baseline));
  const changeSections = [
    {
      key: "customers",
      title: m.changesCustomersTitle,
      fell: byName(data.customerFallers, custMatch),
      grew: byName(data.customerGrowers, custMatch),
      active: !!custMatch,
    },
    {
      key: "products",
      title: m.changesProductsTitle,
      fell: byName(data.productFallers, prodMatch),
      grew: byName(data.productGrowers, prodMatch),
      active: !!prodMatch,
    },
  ];

  const debtGroups = (() => {
    // By how long the debt has been standing, not by the last payment: goods taken yesterday
    // on a running account are not a late debt.
    const owing = unpaidF.filter((r) => r.debt >= DEBT_TRIVIAL);
    const isCritical = (r: (typeof owing)[number]) => (r.debtDays ?? 0) > DEBT_CRITICAL_DAYS || r.overdue >= DEBT_CRITICAL;
    const isFresh = (r: (typeof owing)[number]) => (r.debtDays ?? 0) <= DEBT_FRESH_DAYS;
    return [
      {
        tone: "rose" as const,
        title: m.debtCritical,
        note: m.debtCriticalNote
          .replace("{amount}", money(DEBT_CRITICAL))
          .replace("{days}", String(DEBT_CRITICAL_DAYS))
          .replace("{fresh}", String(DEBT_FRESH_DAYS)),
        rows: owing.filter(isCritical),
      },
      {
        tone: "amber" as const,
        title: m.debtWarn,
        note: m.debtWarnNote.replace("{from}", String(DEBT_FRESH_DAYS + 1)).replace("{to}", String(DEBT_CRITICAL_DAYS)),
        rows: owing.filter((r) => !isCritical(r) && !isFresh(r)),
      },
      {
        tone: "emerald" as const,
        title: m.debtFresh,
        note: m.debtFreshNote.replace("{days}", String(DEBT_FRESH_DAYS)),
        rows: owing.filter((r) => !isCritical(r) && isFresh(r)),
      },
      {
        tone: "slate" as const,
        title: m.debtNone,
        note: m.debtNoneNote.replace("{amount}", money(DEBT_TRIVIAL)),
        rows: unpaidF.filter((r) => r.debt < DEBT_TRIVIAL),
      },
    ];
  })();

  const oosGroups = [
    {
      tone: "rose" as const,
      title: m.oosHigh,
      note: m.oosHighNote.replace("{n}", String(OOS_HIGH_QTY)),
      rows: oosF.filter((r) => r.prevQty >= OOS_HIGH_QTY),
    },
    {
      tone: "amber" as const,
      title: m.oosMid,
      note: m.oosMidNote.replace("{min}", String(OOS_MID_QTY)).replace("{max}", String(OOS_HIGH_QTY - 1)),
      rows: oosF.filter((r) => r.prevQty >= OOS_MID_QTY && r.prevQty < OOS_HIGH_QTY),
    },
    {
      tone: "slate" as const,
      title: m.oosLow,
      note: m.oosLowNote.replace("{n}", String(OOS_MID_QTY)),
      rows: oosF.filter((r) => r.prevQty < OOS_MID_QTY),
    },
  ];

  const lostGroups: { status: LostStatus; tone: Tone; title: string; note?: string; rows: MonthReportData["lostCustomers"] }[] = [
    { status: "late", tone: "rose", title: m.lostLate, note: m.lostLateNote },
    { status: "rare", tone: "amber", title: m.lostRare, note: m.lostRareNote },
    { status: "notDue", tone: "slate", title: m.lostNotDue, note: m.lostNotDueNote },
    { status: "back", tone: "emerald", title: m.lostBack },
  ].map((g) => ({ ...(g as { status: LostStatus; tone: Tone; title: string; note?: string }), rows: lostCustomersF.filter((r) => r.status === g.status) }));

  const chartData = data.daily.map((d) => ({
    day: d.day,
    cur: d.cur === null ? null : fromMs(d.cur),
    prev: d.prev === null ? null : fromMs(d.prev),
  }));

  const lastMonthLabel = shiftMonth(data.thisMonthLabel, -1);
  const olderLabel = shiftMonth(data.current.label, -1);
  const newerLabel = shiftMonth(data.current.label, 1);
  const olderHref = olderLabel >= data.oldestMonthLabel ? `/monthly?m=${olderLabel}` : null;
  const newerHref =
    data.current.label >= data.thisMonthLabel ? null : newerLabel === data.thisMonthLabel ? "/monthly" : `/monthly?m=${newerLabel}`;

  return (
    <div className="space-y-6">
      {/* header + month switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">{m.title}</h1>
          <p className="mt-1 text-sm text-ink-500">{m.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-card">
            <MonthArrow href={olderHref} label={m.olderMonth} dir="prev" />
            <span className="min-w-[9rem] px-2 text-center text-sm font-semibold text-ink-900">
              {monthName(data.current.label)}
            </span>
            <MonthArrow href={newerHref} label={m.newerMonth} dir="next" />
          </div>
          <div className="flex gap-1 rounded-full bg-white p-1 shadow-card">
            {(
              [
                { key: data.thisMonthLabel, label: m.thisMonth, href: "/monthly" },
                { key: lastMonthLabel, label: m.lastMonth, href: "/monthly?m=prev" },
              ] as const
            ).map((o) => (
              <Link
                key={o.key}
                href={o.href}
                prefetch={false}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  data.current.label === o.key ? "bg-brand-500 text-white shadow-soft" : "text-ink-500 hover:text-ink-900"
                }`}
              >
                {o.label}
              </Link>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-3xl bg-white px-5 py-4 text-sm shadow-card">
        <p className="text-ink-900">
          <span className="font-bold">{periodText(data.current)}</span>{" "}
          <span className="text-ink-500">{m.vs}</span> <span className="font-bold">{periodText(data.baseline)}</span>
        </p>
        {data.baseline.partial && (
          <p className="mt-1 text-xs text-ink-400">
            {m.likeForLike}. {m.baselineFull}: {money(data.baselineFullRevenue)}
          </p>
        )}
      </div>

      {/* 1. headline numbers */}
      <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <KpiCard key={k.label} {...k} prevLabel={monthName(data.baseline.label)} />
        ))}
      </div>

      <ProfitBreakdownCard
        cur={data.cur.pl}
        prev={data.prev.pl}
        curLabel={periodText(data.current)}
        prevLabel={periodText(data.baseline)}
      />

      <Card title={m.trendTitle}>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#eef1f8" />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: "#94a0b8", fontSize: 12 }} />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: "#94a0b8", fontSize: 12 }}
              tickFormatter={(v: number) =>
                v >= 1_000_000_000 ? `${(v / 1_000_000_000).toFixed(1)}B` : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(0)}M` : `${v}`
              }
              width={48}
            />
            <Tooltip
              contentStyle={{ borderRadius: 16, border: "none", boxShadow: "0 8px 24px rgba(30,45,90,0.12)" }}
              labelFormatter={(d) => `${m.day} ${d}`}
              formatter={(value: number) => `${formatNumber(value, locale)} ${t.common.sum}`}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="cur" name={monthName(data.current.label)} stroke="#3b63f5" strokeWidth={2.5} dot={false} connectNulls={false} />
            <Line type="monotone" dataKey="prev" name={monthName(data.baseline.label)} stroke="#94a0b8" strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      {/* search: filters every customer table and every product table below */}
      <div className="sticky top-3 z-20 rounded-3xl bg-white/95 p-3 shadow-card backdrop-blur">
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchField icon={Users} value={customerQuery} onChange={setCustomerQuery} placeholder={m.searchCustomer} />
          <SearchField icon={Package} value={productQuery} onChange={setProductQuery} placeholder={m.searchProduct} />
        </div>
        {(custMatch || prodMatch) && (
          <p className="mt-2 flex items-center gap-1.5 px-2 text-xs text-ink-500">
            <Search size={12} />
            {m.searchActive}
          </p>
        )}
      </div>

      {/* 2. what changed: customers and products, each on its own */}
      {changeSections.map((sec) => (
        <Card key={sec.key} title={sec.title}>
          <p className="-mt-2 mb-4 text-xs text-ink-400">{changesHint}</p>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="min-w-0">
              <h4 className="mb-2 text-sm font-semibold text-rose-600">{m.fell}</h4>
              <DataTable rows={sec.fell} columns={moverColumns} emptyText={sec.active ? m.notFound : m.noDrop} rowKey={(r) => r.name} rowTitle={(r) => r.name} />
            </div>
            <div className="min-w-0">
              <h4 className="mb-2 text-sm font-semibold text-emerald-600">{m.grew}</h4>
              <DataTable rows={sec.grew} columns={moverColumns} emptyText={sec.active ? m.notFound : m.noDrop} rowKey={(r) => r.name} rowTitle={(r) => r.name} />
            </div>
          </div>
        </Card>
      ))}

      {/* 3. why it changed */}
      <WhySection
        lenses={data.lenses}
        lostCustomers={data.lostCustomers}
        prevRevenue={prev.revenue}
        curRevenue={cur.revenue}
        periodArrow={periodArrow}
        reactivateMonths={data.rules.reactivateMonths}
        money={signedMoney}
      />

      {/* 3b. customer lists to act on */}
      <CustomerLists data={data} periodLabel={periodText(data.current)} match={custMatch} />

      {/* 4. last month but not this month */}
      <Card title={`${m.lostCustomersTitle} ${countLabel(lostCustomersF.length, data.lostCustomers.length, !!custMatch)}`}>
        <p className="-mt-2 text-xs text-ink-400">{periodArrow}</p>
        <p className="mb-4 mt-1 text-sm text-ink-700">{m.lostHint}</p>
        {lostCustomersF.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">{custMatch ? m.notFound : m.noneGood}</p>
        ) : (
          <div className="space-y-5">
            {lostGroups.map((g) => (
              <ActionGroup key={g.status} tone={g.tone} title={g.title} note={g.note} count={g.rows.length}>
                <DataTable
                  rows={g.rows}
                  emptyText={m.noneGood}
                  rowKey={(r) => r.id}
                  rowTitle={(r) => r.name}
                  preview={g.status === "late" ? PREVIEW_ROWS : 5}
                  columns={[
                    { header: m.name, render: (r) => r.name },
                    { header: `${m.prevRevenue}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prevRevenue, locale) },
                    { header: m.usualInterval, right: true, render: (r) => (r.cycleDays ? m.everyNDays.replace("{n}", String(r.cycleDays)) : "—") },
                    {
                      header: m.lastPurchase,
                      right: true,
                      render: (r) => <DateAgo date={r.lastPurchase} days={r.daysSince} alert={g.status === "late"} />,
                    },
                    {
                      header: `${m.debt}, ${m.amountSum}`,
                      right: true,
                      render: (r) => (r.debt > 0 ? <span className="text-rose-600">{formatMoney(r.debt, locale)}</span> : "—"),
                    },
                  ]}
                />
              </ActionGroup>
            ))}
          </div>
        )}
      </Card>

      <div>
        <Card title={`${m.lostProductsTitle} ${countLabel(lostProductsF.length, data.lostProducts.length, !!prodMatch)}`}>
          <p className="-mt-2 mb-3 text-xs text-ink-400">{periodArrow}</p>
          <DataTable
            rows={lostProductsF}
            emptyText={prodMatch ? m.notFound : m.noneGood}
            rowKey={(r) => r.name}
            columns={[
              { header: m.name, render: (r) => r.name },
              { header: `${m.prevRevenue}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prevRevenue, locale) },
              { header: m.prevQty, right: true, render: (r) => formatNumber(r.prevQty, locale) },
              {
                header: m.stock,
                right: true,
                render: (r) => <span className={r.stock <= 0 ? "font-semibold text-rose-600" : ""}>{formatNumber(r.stock, locale)}</span>,
              },
            ]}
          />
        </Card>
      </div>

      {/* 5. stopped paying, grouped by what to do */}
      <Card title={`${m.unpaidTitle} ${countLabel(unpaidF.length, data.unpaidCustomers.length, !!custMatch)}`}>
        <p className="-mt-2 mb-4 text-sm text-ink-700">{m.unpaidHint}</p>
        {unpaidF.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">{custMatch ? m.notFound : m.noneGood}</p>
        ) : (
          <div className="space-y-5">
            {debtGroups.map((g) => (
              <ActionGroup key={g.tone} tone={g.tone} title={g.title} note={g.note} count={g.rows.length}>
                <DataTable
                  rows={g.rows}
                  emptyText={m.noneGood}
                  rowKey={(r) => r.id}
                  rowTitle={(r) => r.name}
                  preview={g.tone === "slate" ? 5 : PREVIEW_ROWS}
                  columns={[
                    { header: m.name, render: (r) => r.name },
                    {
                      header: `${m.debt}, ${m.amountSum}`,
                      right: true,
                      render: (r) =>
                        r.debt > 0 ? (
                          <span className={`font-bold ${g.tone === "rose" ? "text-rose-600" : g.tone === "amber" ? "text-amber-600" : g.tone === "emerald" ? "text-ink-900" : "text-ink-400"}`}>
                            {formatMoney(r.debt, locale)}
                          </span>
                        ) : (
                          "—"
                        ),
                    },
                    {
                      header: m.debtAge,
                      right: true,
                      render: (r) =>
                        r.debtSince && r.debt >= DEBT_TRIVIAL ? (
                          <span className="inline-flex flex-col items-end max-sm:items-start">
                            <span
                              className={
                                (r.debtDays ?? 0) > DEBT_CRITICAL_DAYS
                                  ? "font-semibold text-rose-600"
                                  : (r.debtDays ?? 0) > DEBT_FRESH_DAYS
                                    ? "font-semibold text-amber-600"
                                    : ""
                              }
                            >
                              {(r.debtOlder ? m.debtAgeOver : m.debtAgeDays).replace("{n}", String(r.debtDays ?? 0))}
                            </span>
                            {r.overdue > 0 && (
                              <span className="text-xs text-ink-400">
                                {m.debtOverduePart
                                  .replace("{days}", String(DEBT_FRESH_DAYS))
                                  .replace("{amount}", formatMoney(r.overdue, locale))}
                              </span>
                            )}
                          </span>
                        ) : (
                          "—"
                        ),
                    },
                    {
                      header: m.lastPurchase,
                      right: true,
                      render: (r) => (r.lastDemandDate ? r.lastDemandDate.slice(0, 10) : "—"),
                    },
                    { header: `${m.prevPaid}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prevPaid, locale) },
                    {
                      header: m.lastPayment,
                      right: true,
                      render: (r) =>
                        r.lastPaymentDate ? (
                          <span className="inline-flex flex-col items-end max-sm:items-start">
                            <span>{r.lastPaymentDate.slice(0, 10)}</span>
                            {r.daysSincePayment !== null && (
                              <span className="text-xs text-ink-400">
                                {m.daysAgo.replace("{n}", String(r.daysSincePayment))}
                              </span>
                            )}
                          </span>
                        ) : (
                          "—"
                        ),
                    },
                  ]}
                />
              </ActionGroup>
            ))}
          </div>
        )}
      </Card>

      {/* 6. sold before, out of stock now, grouped by urgency */}
      <Card title={`${m.oosTitle} ${countLabel(oosF.length, data.outOfStockSold.length, !!prodMatch)}`}>
        <p className="-mt-2 text-xs text-ink-400">{periodArrow}</p>
        <p className="mb-4 mt-1 text-sm text-ink-700">{m.oosHint}</p>
        {oosF.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">{prodMatch ? m.notFound : m.noneGood}</p>
        ) : (
          <div className="space-y-5">
            {oosGroups.map((g) => (
              <ActionGroup key={g.tone} tone={g.tone} title={g.title} note={g.note} count={g.rows.length}>
                <DataTable
                  rows={g.rows}
                  emptyText={m.noneGood}
                  rowKey={(r) => r.name}
                  rowTitle={(r) => r.name}
                  preview={g.tone === "slate" ? 5 : PREVIEW_ROWS}
                  columns={[
                    { header: m.name, render: (r) => r.name },
                    {
                      header: m.oosSoldPrev,
                      right: true,
                      render: (r) => (
                        <span className={`font-bold ${g.tone === "rose" ? "text-rose-600" : g.tone === "amber" ? "text-amber-600" : ""}`}>
                          {formatNumber(r.prevQty, locale)}
                        </span>
                      ),
                    },
                    { header: `${m.oosRevenuePrev}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prevRevenue, locale) },
                    { header: m.oosSoldNow, right: true, render: (r) => formatNumber(r.curQty, locale) },
                    {
                      header: m.oosStockNow,
                      right: true,
                      render: (r) => (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                          {formatNumber(r.stock, locale)}
                        </span>
                      ),
                    },
                  ]}
                />
              </ActionGroup>
            ))}
          </div>
        )}
      </Card>

      {/* 7. ABC analysis */}
      <div>
        <h2 className="text-lg font-bold text-ink-900">{m.abcTitle}</h2>
        <p className="mb-3 mt-1 text-sm text-ink-500">{m.abcHint}</p>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <AbcCard title={m.abcProducts} rows={data.abcProducts} money={money} match={prodMatch} />
          <AbcCard title={m.abcCustomers} rows={data.abcCustomers} money={money} match={custMatch} />
        </div>
      </div>
    </div>
  );
}

function DateAgo({ date, days, alert = false }: { date: string | null; days: number | null; alert?: boolean }) {
  const { t } = useLanguage();
  if (!date) return <>—</>;
  return (
    <span className="inline-flex flex-col items-end max-sm:items-start">
      <span>{date.slice(0, 10)}</span>
      {days !== null && (
        <span className={`text-xs ${alert ? "font-semibold text-rose-600" : "text-ink-400"}`}>
          {t.monthly.daysAgo.replace("{n}", String(days))}
        </span>
      )}
    </span>
  );
}

type ListKey = "new" | "reactivated" | "regularBuy" | "regularPay" | "fullPrice";

const LIST_TONE: Record<ListKey, { on: string; dot: string }> = {
  new: { on: "bg-emerald-500 text-white ring-emerald-500", dot: "bg-emerald-500" },
  reactivated: { on: "bg-brand-500 text-white ring-brand-500", dot: "bg-brand-500" },
  regularBuy: { on: "bg-amber-500 text-white ring-amber-500", dot: "bg-amber-500" },
  regularPay: { on: "bg-amber-500 text-white ring-amber-500", dot: "bg-amber-500" },
  fullPrice: { on: "bg-rose-500 text-white ring-rose-500", dot: "bg-rose-500" },
};

/** The customer lists asked for most often, one tab each, with the rule behind each list spelled out. */
function CustomerLists({
  data: raw,
  periodLabel,
  match,
}: {
  data: MonthReportData;
  periodLabel: string;
  match: ((name: string) => boolean) | null;
}) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const data = {
    ...raw,
    newCustomers: filterBy(raw.newCustomers, match, (x) => x.name),
    reactivatedCustomers: filterBy(raw.reactivatedCustomers, match, (x) => x.name),
    regularBuyersSkipped: filterBy(raw.regularBuyersSkipped, match, (x) => x.name),
    regularPayersSkipped: filterBy(raw.regularPayersSkipped, match, (x) => x.name),
    fullPriceUnpaid: filterBy(raw.fullPriceUnpaid, match, (x) => x.customerName),
  };
  const [tab, setTab] = useState<ListKey>("fullPrice");
  const r = data.rules;
  const fmt = (v: number) => formatMoney(v, locale);
  const n = (v: number) => formatNumber(v, locale);
  const sum = <T,>(rows: T[], f: (x: T) => number) => rows.reduce((s, x) => s + f(x), 0);
  const fill = (tpl: string) =>
    tpl
      .replace("{months}", String(r.regularMonths))
      .replace("{min}", String(r.regularMin))
      .replace("{n}", String(r.reactivateMonths))
      .replace("{days}", String(r.fullPriceDays))
      .replace("{period}", periodLabel);
  const debtCol = <T extends { debt: number }>(): Column<T> => ({
    header: `${m.debt}, ${m.amountSum}`,
    right: true,
    render: (x) => (x.debt > 0 ? <span className="font-semibold text-rose-600">{fmt(x.debt)}</span> : "—"),
  });

  const tabs: { key: ListKey; title: string; count: number; total: number; totalLabel: string }[] = [
    {
      key: "fullPrice",
      title: m.listFullPrice,
      count: data.fullPriceUnpaid.length,
      total: sum(data.fullPriceUnpaid, (x) => x.due),
      totalLabel: m.listTotalDue,
    },
    {
      key: "regularPay",
      title: m.listRegularPay,
      count: data.regularPayersSkipped.length,
      total: sum(data.regularPayersSkipped, (x) => x.avgMonthly),
      totalLabel: m.listTotalAvgPay,
    },
    {
      key: "regularBuy",
      title: m.listRegularBuy,
      count: data.regularBuyersSkipped.length,
      total: sum(data.regularBuyersSkipped, (x) => x.avgMonthly),
      totalLabel: m.listTotalAvgBuy,
    },
    {
      key: "new",
      title: m.listNew,
      count: data.newCustomers.length,
      total: sum(data.newCustomers, (x) => x.revenue),
      totalLabel: m.listTotalRevenue,
    },
    {
      key: "reactivated",
      title: m.listReactivated.replace("{n}", String(r.reactivateMonths)),
      count: data.reactivatedCustomers.length,
      total: sum(data.reactivatedCustomers, (x) => x.revenue),
      totalLabel: m.listTotalRevenue,
    },
  ];
  const active = tabs.find((x) => x.key === tab)!;
  const hint: Record<ListKey, string> = {
    new: m.listNewHint,
    reactivated: m.listReactivatedHint,
    regularBuy: m.listRegularBuyHint,
    regularPay: m.listRegularPayHint,
    fullPrice: m.listFullPriceHint,
  };

  return (
    <section className="overflow-hidden rounded-3xl bg-white shadow-card">
      <header className="border-b border-surface px-5 py-5 sm:px-6">
        <h3 className="text-lg font-bold text-ink-900">{m.listsTitle}</h3>
        <p className="mt-1 text-xs text-ink-500">{m.listsHint}</p>
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-5">
          {tabs.map((x) => {
            const on = x.key === tab;
            return (
              <button
                key={x.key}
                type="button"
                onClick={() => setTab(x.key)}
                aria-pressed={on}
                className={`min-w-0 rounded-2xl p-3 text-left ring-1 transition ${
                  on ? LIST_TONE[x.key].on : "bg-surface text-ink-900 ring-transparent hover:ring-slate-200"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {!on && <span className={`h-2 w-2 shrink-0 rounded-full ${LIST_TONE[x.key].dot}`} />}
                  <span className="text-xs font-semibold leading-tight">{x.title}</span>
                </span>
                <span className="mt-1.5 block text-xl font-bold sm:mt-2 sm:text-2xl">{n(x.count)}</span>
                <span className={`block truncate text-xs ${on ? "text-white/85" : "text-ink-500"}`}>
                  {x.totalLabel}: {fmt(x.total)}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      <div className="p-4 sm:p-6">
        <div className="mb-4 rounded-2xl bg-surface px-4 py-3">
          <p className="text-sm font-bold text-ink-900">{active.title}</p>
          <p className="mt-0.5 text-xs leading-snug text-ink-500">{fill(hint[tab])}</p>
        </div>

        {tab === "new" && (
          <DataTable
            rows={data.newCustomers}
            emptyText={match ? m.notFound : m.noneYet}
            rowKey={(x) => x.id}
            rowTitle={(x) => x.name}
            columns={[
              { header: m.name, render: (x) => x.name },
              { header: m.firstPurchase, right: true, render: (x) => x.firstDate ?? "—" },
              { header: `${m.revenue}, ${m.amountSum}`, right: true, render: (x) => fmt(x.revenue) },
              { header: m.prevOrders, right: true, render: (x) => n(x.orders) },
              { header: `${m.paidCol}, ${m.amountSum}`, right: true, render: (x) => (x.paid > 0 ? fmt(x.paid) : "—") },
              debtCol(),
            ]}
          />
        )}

        {tab === "reactivated" && (
          <DataTable
            rows={data.reactivatedCustomers}
            emptyText={match ? m.notFound : m.noneYet}
            rowKey={(x) => x.id}
            rowTitle={(x) => x.name}
            columns={[
              { header: m.name, render: (x) => x.name },
              {
                header: m.prevPurchase,
                right: true,
                render: (x) => (x.lastBefore ? `≈ ${x.lastBefore}` : m.overYear),
              },
              { header: m.gapCol, right: true, render: (x) => (x.gapDays !== null ? m.nDays.replace("{n}", n(x.gapDays)) : "365+") },
              { header: `${m.revenue}, ${m.amountSum}`, right: true, render: (x) => fmt(x.revenue) },
              { header: m.prevOrders, right: true, render: (x) => n(x.orders) },
              debtCol(),
            ]}
          />
        )}

        {tab === "regularBuy" && (
          <DataTable
            rows={data.regularBuyersSkipped}
            emptyText={match ? m.notFound : m.noneGood}
            rowKey={(x) => x.id}
            rowTitle={(x) => x.name}
            columns={[
              { header: m.name, render: (x) => x.name },
              { header: m.monthsCol, right: true, render: (x) => <MonthsBadge n={x.months} of={r.regularMonths} /> },
              { header: `${m.avgMonthlyBuy}, ${m.amountSum}`, right: true, render: (x) => fmt(x.avgMonthly) },
              { header: m.usualInterval, right: true, render: (x) => (x.cycleDays ? m.everyNDays.replace("{n}", String(x.cycleDays)) : "—") },
              {
                header: m.lastPurchase,
                right: true,
                render: (x) => (
                  <DateAgo date={x.lastDate} days={x.daysSince} alert={x.cycleDays !== null && (x.daysSince ?? 0) > x.cycleDays + 7} />
                ),
              },
              debtCol(),
            ]}
          />
        )}

        {tab === "regularPay" && (
          <DataTable
            rows={data.regularPayersSkipped}
            emptyText={match ? m.notFound : m.noneGood}
            rowKey={(x) => x.id}
            rowTitle={(x) => x.name}
            columns={[
              { header: m.name, render: (x) => x.name },
              { header: m.monthsCol, right: true, render: (x) => <MonthsBadge n={x.months} of={r.regularMonths} /> },
              { header: `${m.avgMonthlyPay}, ${m.amountSum}`, right: true, render: (x) => fmt(x.avgMonthly) },
              { header: m.lastPayment, right: true, render: (x) => <DateAgo date={x.lastDate} days={x.daysSince} alert={(x.daysSince ?? 0) > 45} /> },
              debtCol(),
            ]}
          />
        )}

        {tab === "fullPrice" && (
          <DataTable
            rows={data.fullPriceUnpaid}
            emptyText={match ? m.notFound : m.noneGood}
            rowKey={(x) => x.demandId}
            rowTitle={(x) => x.customerName}
            columns={[
              {
                header: m.customerCol,
                render: (x) => (
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{x.customerName}</span>
                    <span className="shrink-0 text-xs font-normal text-ink-400">№{x.number}</span>
                  </span>
                ),
              },
              {
                header: m.shipDate,
                right: true,
                render: (x) => <DateAgo date={x.date} days={x.days} alert={x.days > 14} />,
              },
              { header: `${m.docSum}, ${m.amountSum}`, right: true, render: (x) => fmt(x.sum) },
              { header: `${m.paidCol}, ${m.amountSum}`, right: true, render: (x) => (x.paid > 0 ? fmt(x.paid) : "—") },
              {
                header: `${m.dueCol}, ${m.amountSum}`,
                right: true,
                render: (x) => <span className="font-bold text-rose-600">{fmt(x.due)}</span>,
              },
              { header: m.priceTypeCol, right: true, render: (x) => <span className="text-xs text-ink-500">{x.priceType}</span> },
            ]}
          />
        )}
      </div>
    </section>
  );
}

function MonthsBadge({ n, of }: { n: number; of: number }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-bold ${n >= of ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}
    >
      {n}/{of}
    </span>
  );
}
