"use client";

import { useState } from "react";
import { ChevronDown, Lightbulb, TrendingDown, TrendingUp, Scale } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { formatMoney, formatNumber, formatPercent } from "@/lib/format";
import type { DropCause, DropLens, LostCustomerRow } from "@/lib/reports";

type Money = (v: number) => string;

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Labels and one-line meanings for every cause, in the current language. */
function useCauseText(lenses: DropLens[], reactivateMonths: number) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const orders = lenses.find((l) => l.key === "orders")?.factors;
  const n1 = (v: number) => formatNumber(v, locale);
  const n2 = (v: number) => v.toFixed(2);
  const sum = (v: number) => `${formatMoney(v, locale)} ${t.common.sum}`;
  const label: Record<DropCause["key"], string> = {
    lostLate: m.causeLostLate,
    lostNotDue: m.causeLostNotDue,
    lostRare: m.causeLostRare,
    customersLess: m.causeCustomersLess,
    customersMore: m.causeCustomersMore,
    newCustomers: m.causeNewCustomers,
    cycleReturn: m.causeCycleReturn,
    reactivated: m.causeReactivated,
    otherSegments: m.causeOtherSegments,
    outOfStock: m.causeOutOfStock,
    notSoldInStock: m.causeNotSoldInStock,
    volume: m.causeVolume,
    price: m.causePrice,
    newProducts: m.causeNewProducts,
    customersCount: m.causeCustomersCount,
    ordersPerCustomer: m.causeOrdersPerCustomer,
    avgCheck: m.causeAvgCheck,
  };
  const desc: Record<DropCause["key"], string> = {
    lostLate: m.descLostLate,
    lostNotDue: m.descLostNotDue,
    lostRare: m.descLostRare,
    customersLess: m.descCustomersLess,
    customersMore: m.descCustomersMore,
    newCustomers: m.descNewCustomers,
    cycleReturn: fill(m.descCycleReturn, { n: reactivateMonths }),
    reactivated: fill(m.descReactivated, { n: reactivateMonths }),
    otherSegments: m.descOtherSegments,
    outOfStock: m.descOutOfStock,
    notSoldInStock: m.descNotSoldInStock,
    volume: m.descVolume,
    price: m.descPrice,
    newProducts: m.descNewProducts,
    customersCount: orders ? fill(m.descCustomersCount, { from: n1(orders.customers[0]), to: n1(orders.customers[1]) }) : "",
    ordersPerCustomer: orders ? fill(m.descOrdersPerCustomer, { from: n2(orders.perCustomer[0]), to: n2(orders.perCustomer[1]) }) : "",
    avgCheck: orders ? fill(m.descAvgCheck, { from: sum(orders.avgCheck[0]), to: sum(orders.avgCheck[1]) }) : "",
  };
  return { label, desc };
}

function FlowTile({
  tone,
  icon: Icon,
  label,
  value,
  sub,
}: {
  tone: "rose" | "emerald" | "ink";
  icon: typeof TrendingDown;
  label: string;
  value: string;
  sub: string;
}) {
  const styles = {
    rose: "bg-rose-50 ring-rose-100 text-rose-700",
    emerald: "bg-emerald-50 ring-emerald-100 text-emerald-700",
    ink: "bg-white ring-slate-200 text-ink-900",
  }[tone];
  const iconBg = { rose: "bg-rose-500", emerald: "bg-emerald-500", ink: "bg-ink-900" }[tone];
  return (
    <div className={`min-w-0 rounded-2xl p-4 ring-1 ${styles}`}>
      <div className="flex items-center gap-2">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-white ${iconBg}`}>
          <Icon size={14} />
        </span>
        <span className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</span>
      </div>
      <p className="mt-2 break-words text-xl font-bold tracking-tight sm:text-2xl">{value}</p>
      <p className="mt-1 text-xs text-ink-500">{sub}</p>
    </div>
  );
}

function CauseRow({
  cause,
  label,
  desc,
  share,
  money,
  countSuffix,
}: {
  cause: DropCause;
  label: string;
  desc: string;
  share: number;
  money: Money;
  countSuffix: string;
}) {
  const { t, locale } = useLanguage();
  const [open, setOpen] = useState(false);
  const neg = cause.amount < 0;
  const canOpen = cause.top.length > 0;
  return (
    <li className="rounded-2xl bg-white p-3 ring-1 ring-slate-100">
      <button
        type="button"
        onClick={() => canOpen && setOpen((v) => !v)}
        className={`w-full text-left ${canOpen ? "cursor-pointer" : "cursor-default"}`}
        aria-expanded={canOpen ? open : undefined}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink-900">
              {label}
              {cause.count !== 0 && (
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-500">
                  {formatNumber(Math.abs(cause.count), locale)} {countSuffix}
                </span>
              )}
            </p>
            {desc && <p className="mt-0.5 text-xs leading-snug text-ink-500">{desc}</p>}
          </div>
          <div className="shrink-0 text-right">
            <p className={`whitespace-nowrap text-sm font-bold ${neg ? "text-rose-600" : "text-emerald-600"}`}>{money(cause.amount)}</p>
            <p className="text-xs font-medium text-ink-400">{formatPercent(share)}</p>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface">
            <div
              className={`h-full rounded-full ${neg ? "bg-rose-500" : "bg-emerald-500"}`}
              style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }}
            />
          </div>
          {canOpen && (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand-600">
              {t.monthly.whoTop}
              <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
            </span>
          )}
        </div>
      </button>
      {open && (
        <ol className="mt-2 space-y-1 border-t border-surface pt-2">
          {cause.top.map((x, i) => (
            <li key={x.name + i} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 truncate text-ink-700" title={x.name}>
                <span className="text-ink-400">{i + 1}. </span>
                {x.name}
              </span>
              <span className={`shrink-0 font-semibold ${x.amount < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(x.amount)}</span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/** One lens: causes that pulled sales down on one side, causes that pushed them up on the other. */
function LensPanel({
  lens,
  title,
  money,
  reactivateMonths,
  lenses,
  wide,
}: {
  lens: DropLens;
  title: string;
  money: Money;
  reactivateMonths: number;
  lenses: DropLens[];
  wide?: boolean;
}) {
  const { t } = useLanguage();
  const m = t.monthly;
  const { label, desc } = useCauseText(lenses, reactivateMonths);
  const down = lens.causes.filter((c) => c.amount < 0).sort((a, b) => a.amount - b.amount);
  const up = lens.causes.filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);
  const downTotal = down.reduce((s, c) => s + c.amount, 0);
  const upTotal = up.reduce((s, c) => s + c.amount, 0);

  const column = (items: DropCause[], total: number, heading: string, tone: "rose" | "emerald") => (
    <div className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h5 className={`text-xs font-bold uppercase tracking-wide ${tone === "rose" ? "text-rose-600" : "text-emerald-600"}`}>{heading}</h5>
        <span className={`text-xs font-bold ${tone === "rose" ? "text-rose-600" : "text-emerald-600"}`}>{money(total)}</span>
      </div>
      {items.length === 0 ? (
        <p className="rounded-2xl bg-white p-3 text-xs text-ink-400 ring-1 ring-slate-100">{m.noDrop}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <CauseRow
              key={c.key}
              cause={c}
              label={label[c.key]}
              desc={desc[c.key]}
              share={total !== 0 ? c.amount / total : 0}
              money={money}
              countSuffix={m.countSuffix}
            />
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="rounded-3xl bg-surface/70 p-4 ring-1 ring-slate-100 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold text-ink-900">{title}</h4>
        <span className="text-xs text-ink-500">
          {m.lensTotal}: <span className={`font-bold ${lens.total < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(lens.total)}</span>
        </span>
      </div>
      <div className={`grid grid-cols-1 gap-4 ${wide ? "md:grid-cols-2" : ""}`}>
        {column(down, downTotal, m.pulledDown, "rose")}
        {column(up, upTotal, m.pushedUp, "emerald")}
      </div>
    </div>
  );
}

export function WhySection({
  lenses,
  lostCustomers,
  prevRevenue,
  curRevenue,
  periodArrow,
  reactivateMonths,
  money,
}: {
  lenses: DropLens[];
  lostCustomers: LostCustomerRow[];
  prevRevenue: number;
  curRevenue: number;
  periodArrow: string;
  reactivateMonths: number;
  money: Money;
}) {
  const { t, locale } = useLanguage();
  const m = t.monthly;
  const { label } = useCauseText(lenses, reactivateMonths);
  const customers = lenses.find((l) => l.key === "customers")!;
  const products = lenses.find((l) => l.key === "products")!;
  const orders = lenses.find((l) => l.key === "orders")!;
  const net = curRevenue - prevRevenue;
  const dropped = net < 0;
  // Same figures as the customer panel's two columns, so no two numbers on the page disagree.
  const lossSum = customers.causes.filter((c) => c.amount < 0).reduce((s, c) => s + c.amount, 0);
  const gainSum = customers.causes.filter((c) => c.amount > 0).reduce((s, c) => s + c.amount, 0);
  const pct = prevRevenue !== 0 ? net / Math.abs(prevRevenue) : null;
  const n = (v: number) => formatNumber(v, locale);
  const plain = (v: number) => `${formatMoney(Math.abs(v), locale)} ${t.common.sum}`;
  const cause = (l: DropLens, k: DropCause["key"]) => l.causes.find((c) => c.key === k);

  // ----- plain-language summary, built only from the numbers above -----
  const lines: string[] = [];
  lines.push(
    fill(dropped ? m.sumHeadlineDown : m.sumHeadlineUp, {
      prev: plain(prevRevenue),
      cur: plain(curRevenue),
      net: plain(net),
      pct: pct === null ? "—" : formatPercent(Math.abs(pct)),
    })
  );
  lines.push(
    fill(m.sumFlow, {
      lossN: n(customers.lossCount),
      loss: plain(lossSum),
      gainN: n(customers.gainCount),
      gain: plain(gainSum),
    })
  );
  const late = cause(customers, "lostLate");
  const notDue = cause(customers, "lostNotDue");
  const rare = cause(customers, "lostRare");
  const lostAmt = (late?.amount ?? 0) + (notDue?.amount ?? 0) + (rare?.amount ?? 0);
  const lostN = (late?.count ?? 0) + (notDue?.count ?? 0) + (rare?.count ?? 0);
  if (lostN > 0) {
    const cyc = median(lostCustomers.filter((r) => r.status === "notDue" && r.cycleDays).map((r) => r.cycleDays!));
    lines.push(
      fill(m.sumLost, {
        n: n(lostN),
        amt: plain(lostAmt),
        notDueN: n(notDue?.count ?? 0),
        notDueAmt: plain(notDue?.amount ?? 0),
        cycle: cyc ?? "—",
        lateN: n(late?.count ?? 0),
        lateAmt: plain(late?.amount ?? 0),
        rareN: n(rare?.count ?? 0),
        rareAmt: plain(rare?.amount ?? 0),
      })
    );
  }
  const biggest = (l: DropLens, sign: -1 | 1) =>
    l.causes
      .filter((c) => Math.sign(c.amount) === sign)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .slice(0, 2);
  const downC = biggest(customers, -1);
  const upC = biggest(customers, 1);
  if (downC.length) lines.push(fill(m.sumTopDown, { list: downC.map((c) => `${label[c.key].toLowerCase()} (${plain(c.amount)})`).join(", ") }));
  if (upC.length) lines.push(fill(m.sumTopUp, { list: upC.map((c) => `${label[c.key].toLowerCase()} (${plain(c.amount)})`).join(", ") }));
  const downP = biggest(products, -1);
  if (downP.length) {
    const p = downP[0];
    lines.push(
      fill(m.sumProducts, {
        cause: label[p.key].toLowerCase(),
        amt: plain(p.amount),
        names: p.top.slice(0, 3).map((x) => x.name).join(", "),
      })
    );
  }
  if (orders.factors) {
    const f = orders.factors;
    lines.push(
      fill(m.sumOrders, {
        c0: n(f.customers[0]),
        c1: n(f.customers[1]),
        f0: f.perCustomer[0].toFixed(2),
        f1: f.perCustomer[1].toFixed(2),
        a0: plain(f.avgCheck[0]),
        a1: plain(f.avgCheck[1]),
      })
    );
  }

  const flowMax = Math.max(Math.abs(lossSum), gainSum, 1);

  return (
    <section className="overflow-hidden rounded-3xl bg-white shadow-card">
      <header
        className={`border-b border-surface bg-gradient-to-br px-5 py-5 sm:px-6 ${dropped ? "from-rose-50 via-white" : "from-emerald-50 via-white"} to-white`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-bold text-ink-900">{dropped ? m.whyDropTitle : m.whyGrowTitle}</h3>
          <span className="text-xs font-medium text-ink-500">{periodArrow}</span>
        </div>
        <p className="mt-1 text-xs text-ink-500">{m.whyHint}</p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FlowTile tone="rose" icon={TrendingDown} label={m.flowLoss} value={money(lossSum)} sub={fill(m.flowLossSub, { n: n(customers.lossCount) })} />
          <FlowTile tone="emerald" icon={TrendingUp} label={m.flowGain} value={money(gainSum)} sub={fill(m.flowGainSub, { n: n(customers.gainCount) })} />
          <FlowTile
            tone="ink"
            icon={Scale}
            label={m.flowNet}
            value={money(net)}
            sub={`${plain(prevRevenue)} → ${plain(curRevenue)}${pct === null ? "" : ` (${net > 0 ? "+" : "−"}${formatPercent(Math.abs(pct))})`}`}
          />
        </div>

        <div className="mt-4 space-y-1.5" aria-hidden>
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-semibold text-rose-600">{m.flowLossShort}</span>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface">
              <div className="h-full rounded-full bg-rose-500" style={{ width: `${(Math.abs(lossSum) / flowMax) * 100}%` }} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] font-semibold text-emerald-600">{m.flowGainShort}</span>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(gainSum / flowMax) * 100}%` }} />
            </div>
          </div>
        </div>
      </header>

      <div className="space-y-5 p-4 sm:p-6">
        <div className="rounded-3xl border border-brand-100 bg-brand-50/60 p-4 sm:p-5">
          <p className="mb-2 flex items-center gap-2 text-sm font-bold text-ink-900">
            <Lightbulb size={16} className="text-brand-600" />
            {m.summaryTitle}
          </p>
          <ul className="space-y-1.5 text-sm leading-relaxed text-ink-700">
            {lines.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </div>

        <LensPanel lens={customers} title={m.lensCustomers} money={money} reactivateMonths={reactivateMonths} lenses={lenses} wide />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <LensPanel lens={products} title={m.lensProducts} money={money} reactivateMonths={reactivateMonths} lenses={lenses} />
          <LensPanel lens={orders} title={m.lensOrders} money={money} reactivateMonths={reactivateMonths} lenses={lenses} />
        </div>
        <p className="text-xs text-ink-400">{m.lensNote}</p>
      </div>
    </section>
  );
}
