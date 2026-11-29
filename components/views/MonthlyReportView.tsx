"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  ArrowDownRight,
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
import type { AbcGroup, AbcRow, DropCause, DropLens, MonthPeriod, MonthReportData, MoverRow } from "@/lib/reports";

const PREVIEW_ROWS = 10;

function pct(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

function signed(text: string, v: number) {
  return v > 0 ? `+${text}` : text;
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

type Tone = "rose" | "amber" | "slate";

const TONE: Record<Tone, { bar: string; chip: string; row: string; dot: string }> = {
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

function AbcCard({ title, rows, money }: { title: string; rows: AbcRow[]; money: (v: number) => string }) {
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
  const filtered = filter === "all" ? rows : rows.filter((r) => r.group === filter);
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
        emptyText={t.common.noData}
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
/** Units sold per month that make an out-of-stock item urgent / important (same pace as the bot's alerts). */
const OOS_HIGH_QTY = 30;
const OOS_MID_QTY = 10;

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

  const changesHint = m.changesHint.replace("{from}", periodText(data.baseline));
  const changeSections = [
    { key: "customers", title: m.changesCustomersTitle, fell: data.customerFallers, grew: data.customerGrowers },
    { key: "products", title: m.changesProductsTitle, fell: data.productFallers, grew: data.productGrowers },
  ];

  const debtGroups = (() => {
    const critical = data.unpaidCustomers.filter(
      (r) => r.debt > 0 && (r.debt >= DEBT_CRITICAL || (r.daysSincePayment ?? 0) > DEBT_CRITICAL_DAYS)
    );
    const warn = data.unpaidCustomers.filter((r) => r.debt > 0 && !critical.includes(r));
    const none = data.unpaidCustomers.filter((r) => r.debt <= 0);
    return [
      {
        tone: "rose" as const,
        title: m.debtCritical,
        note: m.debtCriticalNote.replace("{amount}", money(DEBT_CRITICAL)).replace("{days}", String(DEBT_CRITICAL_DAYS)),
        rows: critical,
      },
      { tone: "amber" as const, title: m.debtWarn, rows: warn },
      { tone: "slate" as const, title: m.debtNone, rows: none },
    ];
  })();

  const oosGroups = [
    {
      tone: "rose" as const,
      title: m.oosHigh,
      note: m.oosHighNote.replace("{n}", String(OOS_HIGH_QTY)),
      rows: data.outOfStockSold.filter((r) => r.prevQty >= OOS_HIGH_QTY),
    },
    {
      tone: "amber" as const,
      title: m.oosMid,
      note: m.oosMidNote.replace("{min}", String(OOS_MID_QTY)).replace("{max}", String(OOS_HIGH_QTY - 1)),
      rows: data.outOfStockSold.filter((r) => r.prevQty >= OOS_MID_QTY && r.prevQty < OOS_HIGH_QTY),
    },
    {
      tone: "slate" as const,
      title: m.oosLow,
      note: m.oosLowNote.replace("{n}", String(OOS_MID_QTY)),
      rows: data.outOfStockSold.filter((r) => r.prevQty < OOS_MID_QTY),
    },
  ];

  const dropped = cur.revenue < prev.revenue;

  const chartData = data.daily.map((d) => ({
    day: d.day,
    cur: d.cur === null ? null : fromMs(d.cur),
    prev: d.prev === null ? null : fromMs(d.prev),
  }));

  return (
    <div className="space-y-6">
      {/* header + month switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">{m.title}</h1>
          <p className="mt-1 text-sm text-ink-500">{m.subtitle}</p>
        </div>
        <div className="flex gap-1 rounded-full bg-white p-1 shadow-card">
          {(
            [
              { mode: "cur", label: m.thisMonth, href: "/monthly" },
              { mode: "prev", label: m.lastMonth, href: "/monthly?m=prev" },
            ] as const
          ).map((o) => (
            <Link
              key={o.mode}
              href={o.href}
              prefetch={false}
              className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                data.mode === o.mode ? "bg-brand-500 text-white shadow-soft" : "text-ink-500 hover:text-ink-900"
              }`}
            >
              {o.label}
            </Link>
          ))}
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

      {/* 2. what changed: customers and products, each on its own */}
      {changeSections.map((sec) => (
        <Card key={sec.key} title={sec.title}>
          <p className="-mt-2 mb-4 text-xs text-ink-400">{changesHint}</p>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="min-w-0">
              <h4 className="mb-2 text-sm font-semibold text-rose-600">{m.fell}</h4>
              <DataTable rows={sec.fell} columns={moverColumns} emptyText={m.noDrop} rowKey={(r) => r.name} rowTitle={(r) => r.name} />
            </div>
            <div className="min-w-0">
              <h4 className="mb-2 text-sm font-semibold text-emerald-600">{m.grew}</h4>
              <DataTable rows={sec.grew} columns={moverColumns} emptyText={m.noDrop} rowKey={(r) => r.name} rowTitle={(r) => r.name} />
            </div>
          </div>
        </Card>
      ))}

      {/* 3. why it changed */}
      <Card title={dropped ? m.whyDropTitle : m.whyGrowTitle}>
        <p className="-mt-2 mb-4 text-xs text-ink-400">{m.whyHint}</p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {data.lenses.map((lens) => (
            <LensCard key={lens.key} lens={lens} dropped={dropped} money={signedMoney} />
          ))}
        </div>
      </Card>

      {/* 4. last month but not this month */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title={`${m.lostCustomersTitle} (${data.lostCustomers.length})`}>
          <p className="-mt-2 mb-3 text-xs text-ink-400">{periodArrow}</p>
          <DataTable
            rows={data.lostCustomers}
            emptyText={m.noneGood}
            rowKey={(r) => r.id}
            columns={[
              { header: m.name, render: (r) => r.name },
              { header: `${m.prevRevenue}, ${m.amountSum}`, right: true, render: (r) => formatMoney(r.prevRevenue, locale) },
              { header: m.prevOrders, right: true, render: (r) => formatNumber(r.prevOrders, locale) },
              {
                header: `${m.debt}, ${m.amountSum}`,
                right: true,
                render: (r) => (r.debt > 0 ? <span className="text-rose-600">{formatMoney(r.debt, locale)}</span> : "—"),
              },
            ]}
          />
        </Card>
        <Card title={`${m.lostProductsTitle} (${data.lostProducts.length})`}>
          <p className="-mt-2 mb-3 text-xs text-ink-400">{periodArrow}</p>
          <DataTable
            rows={data.lostProducts}
            emptyText={m.noneGood}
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
      <Card title={`${m.unpaidTitle} (${data.unpaidCustomers.length})`}>
        <p className="-mt-2 text-xs text-ink-400">{periodArrow}</p>
        <p className="mb-4 mt-1 text-sm text-ink-700">{m.unpaidHint}</p>
        {data.unpaidCustomers.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">{m.noneGood}</p>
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
                          <span className={`font-bold ${g.tone === "rose" ? "text-rose-600" : "text-amber-600"}`}>
                            {formatMoney(r.debt, locale)}
                          </span>
                        ) : (
                          "—"
                        ),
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
                              <span
                                className={`text-xs ${
                                  r.daysSincePayment > DEBT_CRITICAL_DAYS ? "font-semibold text-rose-600" : "text-ink-400"
                                }`}
                              >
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
      <Card title={`${m.oosTitle} (${data.outOfStockSold.length})`}>
        <p className="-mt-2 text-xs text-ink-400">{periodArrow}</p>
        <p className="mb-4 mt-1 text-sm text-ink-700">{m.oosHint}</p>
        {data.outOfStockSold.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">{m.noneGood}</p>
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
          <AbcCard title={m.abcProducts} rows={data.abcProducts} money={money} />
          <AbcCard title={m.abcCustomers} rows={data.abcCustomers} money={money} />
        </div>
      </div>
    </div>
  );
}

function LensCard({ lens, dropped, money }: { lens: DropLens; dropped: boolean; money: (v: number) => string }) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const title = lens.key === "customers" ? m.lensCustomers : lens.key === "products" ? m.lensProducts : m.lensOrders;
  const label: Record<DropCause["key"], string> = {
    lostCustomers: m.causeLostCustomers,
    customersLess: m.causeCustomersLess,
    customersMore: m.causeCustomersMore,
    newCustomers: m.causeNewCustomers,
    returningCustomers: m.causeReturningCustomers,
    outOfStock: m.causeOutOfStock,
    volume: m.causeVolume,
    price: m.causePrice,
    newProducts: m.causeNewProducts,
    fewerOrders: m.causeFewerOrders,
    avgCheck: m.causeAvgCheck,
  };
  // Causes pushing in the direction of the overall change come first; their share is of that direction's total.
  const main = lens.causes.filter((c) => (dropped ? c.amount < 0 : c.amount > 0));
  const offset = lens.causes.filter((c) => (dropped ? c.amount > 0 : c.amount < 0));
  const mainTotal = main.reduce((s, c) => s + Math.abs(c.amount), 0);
  main.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  offset.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

  const countText = (c: DropCause) =>
    c.key === "avgCheck" || c.count === 0 ? "" : ` · ${formatNumber(Math.abs(c.count), locale)} ${m.countSuffix}`;

  return (
    <div className="rounded-3xl bg-surface p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold text-ink-900">{title}</h4>
        <span className={`text-sm font-semibold ${lens.total < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(lens.total)}</span>
      </div>
      <ul className="space-y-3">
        {main.map((c) => {
          const share = mainTotal > 0 ? Math.abs(c.amount) / mainTotal : 0;
          return (
            <li key={c.key}>
              <div className="flex items-start justify-between gap-2 text-xs">
                <span className="text-ink-700">
                  {label[c.key]}
                  <span className="text-ink-400">{countText(c)}</span>
                </span>
                <span className="shrink-0 font-semibold text-ink-900">{formatPercent(share)}</span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-white">
                  <div
                    className={`h-full rounded-full ${dropped ? "bg-rose-500" : "bg-emerald-500"}`}
                    style={{ width: `${Math.max(2, share * 100)}%` }}
                  />
                </div>
                <span className={`shrink-0 text-xs ${dropped ? "text-rose-600" : "text-emerald-600"}`}>{money(c.amount)}</span>
              </div>
            </li>
          );
        })}
        {offset.map((c) => (
          <li key={c.key} className="flex items-start justify-between gap-2 text-xs text-ink-500">
            <span>
              {label[c.key]}
              <span className="text-ink-400">{countText(c)}</span>
            </span>
            <span className={`shrink-0 ${c.amount < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(c.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
