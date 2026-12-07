"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { formatMoney, formatNumber, formatPercent } from "@/lib/format";
import { Card } from "@/components/Card";
import type { ProfitBreakdown, ProfitItem } from "@/lib/reports";

const PREVIEW = 5;

/**
 * How the gross profit and margin were reached, line by line, for the period and its baseline,
 * plus the sold items whose cost would distort it (no cost at all, or sold below cost).
 */
export function ProfitBreakdownCard({
  cur,
  prev,
  curLabel,
  prevLabel,
}: {
  cur: ProfitBreakdown;
  prev: ProfitBreakdown;
  curLabel: string;
  prevLabel: string;
}) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const money = (v: number) => formatMoney(v, locale);
  const diff = (v: number) => `${v > 0 ? "+" : ""}${formatMoney(v, locale)}`;

  type Line = { label: string; note?: string; get: (p: ProfitBreakdown) => number; kind: "plus" | "minus" | "total" | "result" | "pct" };
  const lines: Line[] = [
    { label: m.plGrossSales, note: m.plGrossSalesNote, get: (p) => p.grossSales, kind: "plus" },
    { label: m.plReturns, get: (p) => p.returns, kind: "minus" },
    { label: m.plRevenue, get: (p) => p.revenue, kind: "total" },
    { label: m.plGrossCost, note: m.plGrossCostNote, get: (p) => p.grossCost, kind: "plus" },
    { label: m.plReturnsCost, get: (p) => p.returnsCost, kind: "minus" },
    { label: m.plCogs, get: (p) => p.cogs, kind: "total" },
    { label: m.plProfit, note: m.plProfitNote, get: (p) => p.profit, kind: "result" },
    { label: m.plMargin, note: m.plMarginNote, get: (p) => p.margin, kind: "pct" },
  ];

  const cell = (l: Line, p: ProfitBreakdown) =>
    l.kind === "pct" ? formatPercent(l.get(p)) : `${l.kind === "minus" ? "− " : ""}${money(l.get(p))}`;
  const delta = (l: Line) => {
    const d = l.get(cur) - l.get(prev);
    if (l.kind === "pct") return `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)} p.p.`;
    return diff(l.kind === "minus" ? -d : d);
  };

  return (
    <Card title={m.plTitle}>
      <p className="-mt-2 mb-4 text-sm text-ink-500">{m.plSubtitle}</p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-ink-400">
              <th className="py-2 pr-3 font-medium" />
              <th className="py-2 pr-3 text-right font-medium">{curLabel}</th>
              <th className="py-2 pr-3 text-right font-medium">{prevLabel}</th>
              <th className="py-2 text-right font-medium">{m.plDiff}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const strong = l.kind === "total" || l.kind === "result" || l.kind === "pct";
              const row =
                l.kind === "result"
                  ? "bg-brand-50 text-brand-700"
                  : l.kind === "total"
                    ? "border-t border-surface"
                    : l.kind === "pct"
                      ? "text-ink-900"
                      : "text-ink-700";
              return (
                <tr key={l.label} className={`${row} ${strong ? "font-semibold" : ""}`}>
                  <td className="rounded-l-xl py-2 pl-2 pr-3">
                    {l.label}
                    {l.note && <span className="block text-xs font-normal text-ink-400">{l.note}</span>}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{cell(l, cur)}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-ink-500">{cell(l, prev)}</td>
                  <td className="whitespace-nowrap rounded-r-xl py-2 pr-2 text-right tabular-nums text-ink-500">{delta(l)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 rounded-2xl bg-surface px-4 py-3 text-sm text-ink-700">
        <p>
          <span className="font-semibold">{m.plProfit}:</span> {money(cur.revenue)} − {money(cur.cogs)} ={" "}
          <span className="font-semibold">{money(cur.profit)}</span> {t.common.sum}
        </p>
        <p>
          <span className="font-semibold">{m.plMargin}:</span> {money(cur.profit)} ÷ {money(cur.revenue)} ={" "}
          <span className="font-semibold">{formatPercent(cur.margin)}</span>
        </p>
        <p className="mt-1 text-xs text-ink-400">{m.plSource}</p>
      </div>

      <div className="mt-4 space-y-3">
        {cur.noCost.count === 0 && cur.belowCost.count === 0 ? (
          <p className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            <CheckCircle2 size={16} className="shrink-0" />
            {m.plAllCostsOk}
          </p>
        ) : (
          <>
            {cur.noCost.count > 0 && (
              <ItemList
                tone="amber"
                title={m.plNoCost.replace("{n}", String(cur.noCost.count)).replace("{sum}", money(cur.noCost.sales))}
                note={m.plNoCostNote}
                items={cur.noCost.items}
                total={cur.noCost.count}
                showCost={false}
              />
            )}
            {cur.belowCost.count > 0 && (
              <ItemList
                tone="rose"
                title={m.plBelowCost.replace("{n}", String(cur.belowCost.count)).replace("{sum}", money(cur.belowCost.loss))}
                note={m.plBelowCostNote}
                items={cur.belowCost.items}
                total={cur.belowCost.count}
                showCost
              />
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function ItemList({
  tone,
  title,
  note,
  items,
  total,
  showCost,
}: {
  tone: "amber" | "rose";
  title: string;
  note: string;
  items: ProfitItem[];
  total: number;
  showCost: boolean;
}) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, PREVIEW);
  const bar = tone === "amber" ? "border-amber-500 bg-amber-50" : "border-rose-500 bg-rose-50";
  const icon = tone === "amber" ? "text-amber-500" : "text-rose-500";
  return (
    <section className="space-y-2">
      <div className={`flex items-start gap-2 rounded-2xl border-l-4 px-3 py-2 ${bar}`}>
        <AlertTriangle size={16} className={`mt-0.5 shrink-0 ${icon}`} />
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink-900">{title}</p>
          <p className="text-xs text-ink-500">{note}</p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-ink-400">
              <th className="py-1.5 pr-3 font-medium">{m.plItem}</th>
              <th className="py-1.5 pr-3 text-right font-medium">{m.plQty}</th>
              <th className="py-1.5 pr-3 text-right font-medium">{m.plItemSales}</th>
              {showCost && <th className="py-1.5 pr-3 text-right font-medium">{m.plItemCost}</th>}
              {showCost && <th className="py-1.5 text-right font-medium">{m.plItemLoss}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.name} className="border-t border-surface text-ink-700">
                <td className="py-1.5 pr-3">{i.name}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatNumber(i.qty, locale)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(i.sales, locale)}</td>
                {showCost && <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(i.cost, locale)}</td>}
                {showCost && <td className="py-1.5 text-right tabular-nums text-rose-600">{formatMoney(i.cost - i.sales, locale)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length > PREVIEW && (
        <button type="button" onClick={() => setOpen(!open)} className="text-sm font-medium text-brand-500 hover:text-brand-600">
          {open ? m.showLess : `${m.showAll} (${total})`}
        </button>
      )}
    </section>
  );
}
