"use client";

import { Fragment, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  ChevronUp,
  ChevronDown,
  Download,
  ChevronRight,
  ShoppingCart,
  Wallet,
  Scale,
  CalendarDays,
  Users,
  Tag,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { formatMoney, formatCompactMoney, formatNumber } from "@/lib/format";
import { Card } from "@/components/Card";
import { Spinner } from "@/components/Spinner";
import type { YearlyReportData } from "@/lib/yearlyReport";
import type { CounterpartySegment } from "@/lib/reports";

type SortKey =
  | "name"
  | "shipments"
  | "shipped"
  | "onTime"
  | "onTimePct"
  | "paidPct"
  | "grade"
  | "late"
  | "paid"
  | "debt"
  | "payCount"
  | "payIn"
  | "avgDays"
  | "lastDay"
  | "balance";
type SortDir = "asc" | "desc";
type SegmentFilter = CounterpartySegment | "all";
type DebtFilter = "all" | "debt" | "clean";
/** Payment discipline: A best … D risky; N = nothing due yet in the period. */
type Grade = "A" | "B" | "C" | "D" | "N";
const GRADES: Grade[] = ["A", "B", "C", "D", "N"];
const GRADE_RANK: Record<Grade, number> = { A: 4, B: 3, C: 2, D: 1, N: 0 };

const GRADE_BADGE: Record<Grade, string> = {
  A: "bg-emerald-500 text-white",
  B: "bg-sky-500 text-white",
  C: "bg-amber-500 text-white",
  D: "bg-rose-500 text-white",
  N: "bg-ink-200 text-ink-600",
};
const GRADE_ROW: Record<Grade, string> = {
  A: "bg-emerald-50/60 hover:bg-emerald-50",
  B: "bg-sky-50/60 hover:bg-sky-50",
  C: "bg-amber-50/60 hover:bg-amber-50",
  D: "bg-rose-50/70 hover:bg-rose-50",
  N: "hover:bg-surface/60",
};
const GRADE_CARD: Record<Grade, string> = {
  A: "border-emerald-400 bg-emerald-50",
  B: "border-sky-400 bg-sky-50",
  C: "border-amber-400 bg-amber-50",
  D: "border-rose-400 bg-rose-50",
  N: "border-ink-200 bg-surface",
};

/**
 * Grade = what share of the goods taken in the period is paid for:
 *  A — 95% or more, B — 80–95%, C — 60–80%, D — under 60%.
 */
function gradeOf(shipped: number, paid: number): Grade {
  if (shipped <= 0) return "N";
  const p = paid / shipped;
  return p >= 0.95 ? "A" : p >= 0.8 ? "B" : p >= 0.6 ? "C" : "D";
}

/** Unpaid goods older than this many days count as overdue. */
const OVERDUE_DAYS = 30;

function paidTone(p: number): string {
  return p >= 0.95 ? "bg-emerald-500" : p >= 0.8 ? "bg-lime-500" : p >= 0.6 ? "bg-amber-500" : "bg-rose-500";
}
function paidText(p: number): string {
  return p >= 0.95 ? "text-emerald-700" : p >= 0.8 ? "text-lime-700" : p >= 0.6 ? "text-amber-700" : "text-rose-700";
}

interface Row {
  idx: number;
  id: string;
  name: string;
  stateName: string;
  shipments: number;
  shipped: number;
  onTime: number;
  onTimePct: number;
  paidPct: number;
  grade: Grade;
  dueShipped: number;
  dueOnTime: number;
  late: number;
  paid: number;
  debt: number;
  overdue: number;
  payCount: number;
  payIn: number;
  avgDays: number | null;
  lastDay: number;
  balance: number;
  months: { shipped: number; paid: number; payIn: number }[];
}

const DEADLINE_PRESETS = [5, 15, 30, 45, 60];

function monthStartDay(year: number, month: number): number {
  return Math.round((Date.UTC(year, month, 1) - Date.UTC(year, 0, 1)) / 86_400_000);
}

function dayToYmd(year: number, day: number): string {
  return new Date(Date.UTC(year, 0, 1) + day * 86_400_000).toISOString().slice(0, 10);
}

function SortHeader({
  label,
  k,
  sortKey,
  sortDir,
  onSort,
  align = "right",
  hint,
}: {
  label: string;
  k: SortKey;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (k: SortKey) => void;
  align?: "left" | "right";
  hint?: string;
}) {
  const active = sortKey === k;
  return (
    <th className={`whitespace-nowrap px-2 pb-2 font-medium ${align === "right" ? "text-right" : "text-left"}`} title={hint}>
      <button
        onClick={() => onSort(k)}
        className={`inline-flex items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""} ${
          active ? "text-brand-600" : "text-ink-400 hover:text-ink-700"
        }`}
      >
        {label}
        {active ? sortDir === "asc" ? <ChevronUp size={13} /> : <ChevronDown size={13} /> : <ChevronDown size={13} className="opacity-0" />}
      </button>
    </th>
  );
}

function Stat({ label, value, sub, tone = "ink" }: { label: string; value: string; sub?: string; tone?: "ink" | "good" | "bad" }) {
  const color = tone === "good" ? "text-emerald-600" : tone === "bad" ? "text-rose-600" : "text-ink-900";
  return (
    <div className="rounded-3xl bg-white p-4 shadow-card">
      <p className="text-xs text-ink-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-400">{sub}</p>}
    </div>
  );
}

const selectCls = "rounded-full bg-white px-3 py-2 text-sm text-ink-900 shadow-card outline-none";
const pillSelect = "cursor-pointer rounded-full bg-white px-3 py-1.5 text-sm font-medium text-ink-900 shadow-soft outline-none";

function Segmented({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-full bg-surface p-1">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
            value === v ? "bg-white text-brand-600 shadow-soft" : "text-ink-500 hover:text-ink-900"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function YearlyReportView({ data, years }: { data: YearlyReportData; years: number[] }) {
  const { t, locale } = useLanguage();
  const y = t.yearly;
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const lastMonth = Math.min(11, new Date(Date.UTC(data.year, 0, 1) + (data.daysElapsed - 1) * 86_400_000).getUTCMonth());
  const [fromMonth, setFromMonth] = useState(0);
  const [toMonth, setToMonth] = useState(lastMonth);
  const deadline = OVERDUE_DAYS;
  const [segment, setSegment] = useState<SegmentFilter>("customer");
  const [status, setStatus] = useState("");
  const [debtFilter, setDebtFilter] = useState<DebtFilter>("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("shipped");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [limit, setLimit] = useState(100);
  const [open, setOpen] = useState<number | null>(null);
  const [gradeFilter, setGradeFilter] = useState<Grade | "all">("all");

  const money = (v: number) => formatMoney(v, locale);
  const statuses = useMemo(
    () => [...new Set(data.agents.map((a) => a.stateName).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [data.agents]
  );

  const todayDay = data.daysElapsed - 1;
  const allRows = useMemo<Row[]>(() => {
    const fromDay = monthStartDay(data.year, fromMonth);
    const toDay = monthStartDay(data.year, toMonth + 1) - 1;
    const byAgent = new Map<number, Row & { daySum: number; dayWeight: number }>();
    const get = (i: number) => {
      let r = byAgent.get(i);
      if (!r) {
        const a = data.agents[i];
        r = {
          idx: i,
          id: a.id,
          name: a.name,
          stateName: a.stateName,
          shipments: 0,
          shipped: 0,
          onTime: 0,
          onTimePct: 0,
          paidPct: 0,
          grade: "N",
          dueShipped: 0,
          dueOnTime: 0,
          late: 0,
          paid: 0,
          debt: 0,
          overdue: 0,
          payCount: 0,
          payIn: 0,
          avgDays: null,
          lastDay: -1,
          balance: a.balance,
          months: Array.from({ length: 12 }, () => ({ shipped: 0, paid: 0, payIn: 0 })),
          daySum: 0,
          dayWeight: 0,
        };
        byAgent.set(i, r);
      }
      return r;
    };
    const monthOf = (day: number) => new Date(Date.UTC(data.year, 0, 1) + day * 86_400_000).getUTCMonth();

    for (const [a, day, sum, payed, ret, events] of data.demands) {
      if (day < fromDay || day > toDay) continue;
      const net = Math.max(0, sum - ret);
      if (net <= 0 && sum > 0) continue; // fully returned
      const paid = Math.min(net, payed);
      let onTime = 0;
      for (const [after, s] of events) if (after <= deadline) onTime += s;
      onTime = Math.min(onTime, paid);
      const r = get(a);
      r.shipments += 1;
      r.shipped += net;
      r.paid += paid;
      r.onTime += onTime;
      r.late += paid - onTime;
      const due = net - paid;
      r.debt += due;
      if (todayDay - day > deadline) {
        r.dueShipped += net;
        r.dueOnTime += onTime;
        if (due > 0) r.overdue += due;
      }
      for (const [after, s] of events) {
        r.daySum += after * s;
        r.dayWeight += s;
      }
      if (day > r.lastDay) r.lastDay = day;
      const m = r.months[monthOf(day)];
      m.shipped += net;
      m.paid += paid;
    }
    for (const [a, day, sum] of data.payments) {
      if (day < fromDay || day > toDay) continue;
      const r = get(a);
      r.payCount += 1;
      r.payIn += sum;
      r.months[monthOf(day)].payIn += sum;
    }

    const q = query.trim().toLowerCase();
    const list: Row[] = [];
    for (const r of byAgent.values()) {
      const agent = data.agents[r.idx];
      if (segment !== "all" && agent.segment !== segment) continue;
      if (status && agent.stateName !== status) continue;
      if (q && !r.name.toLowerCase().includes(q)) continue;
      if (debtFilter === "debt" && r.debt <= 100) continue;
      if (debtFilter === "clean" && r.debt > 100) continue;
      r.onTimePct = r.shipped > 0 ? r.onTime / r.shipped : 0;
      r.paidPct = r.shipped > 0 ? r.paid / r.shipped : 0;
      r.grade = gradeOf(r.shipped, r.paid);
      r.avgDays = r.dayWeight > 0 ? r.daySum / r.dayWeight : null;
      list.push(r);
    }
    return list;
  }, [data, fromMonth, toMonth, deadline, segment, status, debtFilter, query, todayDay]);

  const gradeSummary = useMemo(() => {
    const out = Object.fromEntries(GRADES.map((g) => [g, { count: 0, shipped: 0, debt: 0 }])) as Record<
      Grade,
      { count: number; shipped: number; debt: number }
    >;
    for (const r of allRows) {
      out[r.grade].count += 1;
      out[r.grade].shipped += r.shipped;
      out[r.grade].debt += r.debt;
    }
    return out;
  }, [allRows]);

  const rows = useMemo<Row[]>(() => {
    const list = gradeFilter === "all" ? [...allRows] : allRows.filter((r) => r.grade === gradeFilter);
    const mul = sortDir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      if (sortKey === "grade") return (GRADE_RANK[a.grade] - GRADE_RANK[b.grade]) * mul || b.shipped - a.shipped;
      if (sortKey === "name") return a.name.localeCompare(b.name) * mul;
      if (sortKey === "avgDays") {
        const av = a.avgDays ?? (sortDir === "asc" ? Infinity : -Infinity);
        const bv = b.avgDays ?? (sortDir === "asc" ? Infinity : -Infinity);
        return (av - bv) * mul;
      }
      return (a[sortKey] - b[sortKey]) * mul || b.shipped - a.shipped;
    });
  }, [allRows, gradeFilter, sortKey, sortDir]);

  const totals = useMemo(() => {
    const s = { shipped: 0, onTime: 0, late: 0, paid: 0, debt: 0, overdue: 0, shipments: 0, payCount: 0, payIn: 0 };
    for (const r of rows) {
      s.shipped += r.shipped;
      s.onTime += r.onTime;
      s.late += r.late;
      s.paid += r.paid;
      s.debt += r.debt;
      s.overdue += r.overdue;
      s.shipments += r.shipments;
      s.payCount += r.payCount;
      s.payIn += r.payIn;
    }
    return s;
  }, [rows]);

  // Whole company for the chosen months, before segment/status/debt/search filters. Money in
  // counts only payments from counterparties, so transfers between our own accounts
  // ("перемещение", from one of our organizations) are left out.
  const grand = useMemo(() => {
    const fromDay = monthStartDay(data.year, fromMonth);
    const toDay = monthStartDay(data.year, toMonth + 1) - 1;
    const g = { sales: 0, shipments: 0, moneyIn: 0, payments: 0 };
    for (const [, day, sum, , ret] of data.demands) {
      if (day < fromDay || day > toDay) continue;
      g.sales += Math.max(0, sum - ret);
      g.shipments += 1;
    }
    for (const [, day, sum] of data.payments) {
      if (day < fromDay || day > toDay) continue;
      g.moneyIn += sum;
      g.payments += 1;
    }
    return g;
  }, [data, fromMonth, toMonth]);

  const quickRanges = [
    { label: y.wholeYear, from: 0, to: lastMonth },
    ...[0, 1, 2, 3]
      .filter((q) => q * 3 <= lastMonth)
      .map((q) => ({ label: `${q + 1}-${y.quarterShort}`, from: q * 3, to: Math.min(q * 3 + 2, lastMonth) })),
  ];
  const filtersChanged =
    fromMonth !== 0 || toMonth !== lastMonth || segment !== "customer" || status !== "" || debtFilter !== "all" || gradeFilter !== "all";
  const resetFilters = () => {
    setFromMonth(0);
    setToMonth(lastMonth);
    setSegment("customer");
    setStatus("");
    setDebtFilter("all");
    setGradeFilter("all");
  };

  const allRowsShipped = useMemo(() => allRows.reduce((t, r) => t + r.shipped, 0), [allRows]);
  const totalsAll = { shipped: allRowsShipped };

  const onSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir(k === "name" || k === "grade" ? "asc" : "desc");
    }
  };

  const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
  const monthNames = y.months;

  const exportCsv = () => {
    const head = [
      "#",
      y.colName,
      y.colStatus,
      y.colShipments,
      y.colGrade,
      y.colShipped,
      y.colPaidPct,
      y.colPaid,
      y.colDebt,
      y.colOverdue,
      y.colPayCount,
      y.colPayIn,
      y.colAvgDays,
      y.colLast,
      y.colBalance,
    ];
    const num = (v: number) => (v / 100).toFixed(0);
    const lines = rows.map((r, i) =>
      [
        i + 1,
        `"${r.name.replace(/"/g, '""')}"`,
        `"${r.stateName}"`,
        r.shipments,
        r.grade === "N" ? "" : r.grade,
        num(r.shipped),
        (r.paidPct * 100).toFixed(0),
        num(r.paid),
        num(r.debt),
        num(r.overdue),
        r.payCount,
        num(r.payIn),
        r.avgDays === null ? "" : r.avgDays.toFixed(0),
        r.lastDay >= 0 ? dayToYmd(data.year, r.lastDay) : "",
        num(r.balance),
      ].join(";")
    );
    const blob = new Blob(["﻿" + [head.join(";"), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kontragentlar_${data.year}_${fromMonth + 1}-${toMonth + 1}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink-900">{y.title}</h1>
          <p className="text-sm text-ink-500">{y.subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          {pending && <Spinner />}
          <select
            value={data.year}
            onChange={(e) => startTransition(() => router.push(`/yearly?y=${e.target.value}`))}
            className={`${selectCls} font-semibold`}
          >
            {years.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* company-wide totals for the chosen months, before any filter */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-3xl bg-gradient-to-br from-brand-500 to-brand-600 p-5 text-white shadow-card">
          <div className="flex items-center gap-2 text-sm text-white/80">
            <ShoppingCart size={16} /> {y.grandSales}
          </div>
          <p className="mt-2 text-3xl font-bold">{formatCompactMoney(grand.sales, locale)}</p>
          <p className="mt-1 text-xs text-white/70">
            {money(grand.sales)} {t.common.sum} · {formatNumber(grand.shipments, locale)} {y.shipmentsWord}
          </p>
        </div>
        <div className="rounded-3xl bg-gradient-to-br from-emerald-500 to-emerald-600 p-5 text-white shadow-card">
          <div className="flex items-center gap-2 text-sm text-white/80">
            <Wallet size={16} /> {y.grandMoneyIn}
          </div>
          <p className="mt-2 text-3xl font-bold">{formatCompactMoney(grand.moneyIn, locale)}</p>
          <p className="mt-1 text-xs text-white/70">
            {money(grand.moneyIn)} {t.common.sum} · {formatNumber(grand.payments, locale)} {y.paymentsWord}
          </p>
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-card">
          <div className="flex items-center gap-2 text-sm text-ink-500">
            <Scale size={16} /> {y.grandGap}
          </div>
          <p className={`mt-2 text-3xl font-bold ${grand.sales - grand.moneyIn > 0 ? "text-rose-600" : "text-emerald-600"}`}>
            {formatCompactMoney(grand.sales - grand.moneyIn, locale)}
          </p>
          <p className="mt-1 text-xs text-ink-400">
            {grand.sales > 0 ? `${y.grandCollected}: ${pct(grand.moneyIn / grand.sales)}` : "—"}
          </p>
        </div>
      </div>
      <p className="-mt-2 px-2 text-xs text-ink-400">{y.grandNote}</p>

      {/* filters */}
      <Card>
        <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-end">
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-500">
              <CalendarDays size={14} /> {y.period}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-full bg-surface p-1">
                <select value={fromMonth} onChange={(e) => setFromMonth(Math.min(Number(e.target.value), toMonth))} className={pillSelect}>
                  {monthNames.map((m, i) => (
                    <option key={i} value={i}>
                      {m}
                    </option>
                  ))}
                </select>
                <span className="text-ink-300">→</span>
                <select value={toMonth} onChange={(e) => setToMonth(Math.max(Number(e.target.value), fromMonth))} className={pillSelect}>
                  {monthNames.map((m, i) => (
                    <option key={i} value={i}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1">
                {quickRanges.map((q) => {
                  const active = fromMonth === q.from && toMonth === q.to;
                  return (
                    <button
                      key={q.label}
                      onClick={() => {
                        setFromMonth(q.from);
                        setToMonth(q.to);
                      }}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${active ? "bg-brand-500 text-white shadow-soft" : "bg-surface text-ink-500 hover:text-ink-900"}`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-500">
              <Users size={14} /> {y.segment}
            </p>
            <Segmented
              value={segment}
              onChange={(v) => setSegment(v as SegmentFilter)}
              options={[
                ["customer", y.segCustomers],
                ["supplier", y.segSuppliers],
                ["employee", y.segEmployees],
                ["all", t.common.all],
              ]}
            />
          </div>

          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-500">
              <Tag size={14} /> {y.statusLabel}
            </p>
            <div className="inline-flex rounded-full bg-surface p-1">
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={pillSelect}>
                <option value="">{y.allStatuses}</option>
                {statuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-500">
              <AlertCircle size={14} /> {y.debtFilter}
            </p>
            <Segmented
              value={debtFilter}
              onChange={(v) => setDebtFilter(v as DebtFilter)}
              options={[
                ["all", t.common.all],
                ["debt", y.onlyDebtors],
                ["clean", y.onlyClean],
              ]}
            />
          </div>

          {filtersChanged && (
            <button
              onClick={resetFilters}
              className="inline-flex items-center gap-1 self-start rounded-full px-3 py-2 text-xs font-medium text-ink-500 hover:bg-surface hover:text-ink-900 lg:self-end"
            >
              <RotateCcw size={13} /> {y.resetFilters}
            </button>
          )}
        </div>
      </Card>

      {/* totals for the filtered counterparties */}
      <p className="-mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-ink-400">{y.filteredTitle}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Stat label={y.statCounterparties} value={formatNumber(rows.length, locale)} sub={`${formatNumber(totals.shipments, locale)} ${y.shipmentsWord}`} />
        <Stat label={y.colShipped} value={formatCompactMoney(totals.shipped, locale)} sub={grand.sales > 0 ? `${y.shareOfAll}: ${pct(totals.shipped / grand.sales)}` : undefined} />
        <Stat
          label={y.colPaid}
          value={totals.shipped > 0 ? pct(totals.paid / totals.shipped) : "—"}
          sub={formatCompactMoney(totals.paid, locale)}
          tone="good"
        />
        <Stat
          label={y.colDebt}
          value={formatCompactMoney(totals.debt, locale)}
          sub={`${y.colOverdue}: ${formatCompactMoney(totals.overdue, locale)}`}
          tone="bad"
        />
        <Stat label={y.colPayIn} value={formatCompactMoney(totals.payIn, locale)} sub={`${formatNumber(totals.payCount, locale)} ${y.paymentsWord}`} />
      </div>

      {/* payment grades */}
      <Card title={y.gradesTitle}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <button
            onClick={() => setGradeFilter("all")}
            className={`rounded-2xl border-2 p-3 text-left transition ${gradeFilter === "all" ? "border-brand-500 bg-brand-50" : "border-transparent bg-surface hover:border-ink-200"}`}
          >
            <p className="text-xs font-semibold text-ink-700">{t.common.all}</p>
            <p className="mt-1 text-lg font-bold text-ink-900">{formatNumber(allRows.length, locale)}</p>
            <p className="text-[11px] text-ink-400">{formatCompactMoney(totalsAll.shipped, locale)}</p>
          </button>
          {GRADES.map((g) => {
            const gs = gradeSummary[g];
            const active = gradeFilter === g;
            return (
              <button
                key={g}
                onClick={() => setGradeFilter(active ? "all" : g)}
                className={`rounded-2xl border-2 p-3 text-left transition ${active ? GRADE_CARD[g] : "border-transparent bg-surface hover:border-ink-200"}`}
                title={y.gradeHint[g]}
              >
                <div className="flex items-center gap-2">
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${GRADE_BADGE[g]}`}>{g === "N" ? "—" : g}</span>
                  <span className="text-xs font-semibold text-ink-700">{y.gradeName[g]}</span>
                </div>
                <p className="mt-1 text-lg font-bold text-ink-900">{formatNumber(gs.count, locale)}</p>
                <p className="text-[11px] text-ink-400">
                  {formatCompactMoney(gs.shipped, locale)}
                  {allRowsShipped > 0 && ` · ${pct(gs.shipped / allRowsShipped)}`}
                </p>
                {gs.debt > 100 && <p className="text-[11px] text-rose-500">{y.colDebt}: {formatCompactMoney(gs.debt, locale)}</p>}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-ink-400">{y.gradeNote}</p>
      </Card>

      {/* table */}
      <Card
        title={y.tableTitle}
        action={
          <button onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-brand-50">
            <Download size={14} /> Excel (CSV)
          </button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-full bg-surface px-4 py-2">
            <Search size={16} className="text-ink-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.common.search}
              className="w-full bg-transparent text-sm outline-none placeholder:text-ink-400"
            />
          </div>
          <select value={`${sortKey}:${sortDir}`} onChange={(e) => {
            const [k, d] = e.target.value.split(":");
            setSortKey(k as SortKey);
            setSortDir(d as SortDir);
          }} className={`${selectCls} bg-surface shadow-none`}>
            <option value="shipped:desc">{y.quickTopBuyers}</option>
            <option value="grade:desc">{y.quickBestGrade}</option>
            <option value="grade:asc">{y.quickWorstGrade}</option>
            <option value="paidPct:asc">{y.quickLowPaidPct}</option>
            <option value="shipped:asc">{y.quickLowBuyers}</option>
            <option value="paidPct:desc">{y.quickBestPayers}</option>
            <option value="debt:desc">{y.quickTopDebt}</option>
            <option value="shipments:desc">{y.quickMostShipments}</option>
            <option value="payCount:desc">{y.quickMostPayments}</option>
            <option value="avgDays:desc">{y.quickSlowest}</option>
            {/* keeps the select in sync when a column header sets some other order */}
            {![
              "shipped:desc", "grade:desc", "grade:asc", "paidPct:asc", "shipped:asc", "paidPct:desc", "debt:desc", "shipments:desc", "payCount:desc", "avgDays:desc",
            ].includes(`${sortKey}:${sortDir}`) && <option value={`${sortKey}:${sortDir}`}>{y.customSort}</option>}
          </select>
          <button
            onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            className="inline-flex items-center gap-1 rounded-full bg-surface px-3 py-2 text-sm text-ink-700 hover:bg-brand-50"
            title={y.flip}
          >
            {sortDir === "desc" ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            {sortDir === "desc" ? y.topDown : y.bottomUp}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1150px] text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-ink-400">
                <th className="px-2 pb-2 text-left font-medium">#</th>
                <SortHeader label={y.colGrade} k="grade" align="left" sortKey={sortKey} sortDir={sortDir} onSort={onSort} hint={y.gradeNote} />
                <SortHeader label={y.colName} k="name" align="left" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colShipments} k="shipments" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colShipped} k="shipped" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colPaidPct} k="paidPct" sortKey={sortKey} sortDir={sortDir} onSort={onSort} hint={y.paidPctHint} />
                <SortHeader label={y.colPaid} k="paid" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colDebt} k="debt" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colPayCount} k="payCount" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colPayIn} k="payIn" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colAvgDays} k="avgDays" sortKey={sortKey} sortDir={sortDir} onSort={onSort} hint={y.avgDaysHint} />
                <SortHeader label={y.colLast} k="lastDay" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colBalance} k="balance" sortKey={sortKey} sortDir={sortDir} onSort={onSort} hint={y.balanceHint} />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface">
              {rows.slice(0, limit).map((r, i) => {
                return (
                  <Fragment key={r.id}>
                    <tr className={`cursor-pointer ${GRADE_ROW[r.grade]}`} onClick={() => setOpen(open === r.idx ? null : r.idx)}>
                      <td className="px-2 py-2.5 text-ink-400">{i + 1}</td>
                      <td className="px-2 py-2.5" title={y.gradeHint[r.grade]}>
                        <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${GRADE_BADGE[r.grade]}`}>
                          {r.grade === "N" ? "—" : r.grade}
                        </span>
                      </td>
                      <td className="max-w-[260px] px-2 py-2.5">
                        <div className="flex items-center gap-1">
                          <ChevronRight size={14} className={`shrink-0 text-ink-300 transition-transform ${open === r.idx ? "rotate-90" : ""}`} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink-900">{r.name}</p>
                            {r.stateName && <p className="truncate text-xs text-ink-400">{r.stateName}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right text-ink-700">{r.shipments}</td>
                      <td className="px-2 py-2.5 text-right font-semibold text-ink-900">{money(r.shipped)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <div className="ml-auto flex w-24 items-center justify-end gap-1.5">
                          <div className="h-2 w-12 overflow-hidden rounded-full bg-white ring-1 ring-ink-100">
                            <div className={`h-full ${paidTone(r.paidPct)}`} style={{ width: `${Math.min(100, Math.round(r.paidPct * 100))}%` }} />
                          </div>
                          <span className={`text-xs font-bold ${paidText(r.paidPct)}`}>{pct(r.paidPct)}</span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right text-ink-700">{money(r.paid)}</td>
                      <td className="px-2 py-2.5 text-right">
                        {r.debt > 100 ? (
                          <div>
                            <p className="font-semibold text-rose-600">{money(r.debt)}</p>
                            {r.overdue > 100 && (
                              <p className="text-[11px] text-rose-400">
                                {y.colOverdue}: {money(r.overdue)}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-ink-300">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right text-ink-700">{r.payCount}</td>
                      <td className="px-2 py-2.5 text-right text-ink-700">{money(r.payIn)}</td>
                      <td className="px-2 py-2.5 text-right text-ink-500">{r.avgDays === null ? "—" : `${r.avgDays.toFixed(0)} ${y.daysShort}`}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-ink-500">{r.lastDay >= 0 ? dayToYmd(data.year, r.lastDay) : "—"}</td>
                      <td className={`px-2 py-2.5 text-right font-semibold ${r.balance < 0 ? "text-rose-500" : r.balance > 0 ? "text-emerald-500" : "text-ink-400"}`}>
                        {money(r.balance)}
                      </td>
                    </tr>
                    {open === r.idx && (
                      <tr className="bg-surface/50">
                        <td />
                        <td colSpan={12} className="px-2 py-3">
                          <div className="overflow-x-auto">
                            <table className="text-xs">
                              <thead>
                                <tr className="text-ink-400">
                                  <th className="pr-4 text-left font-medium" />
                                  {monthNames.map((m, mi) => (
                                    <th key={mi} className="px-2 text-right font-medium">
                                      {m.slice(0, 3)}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {(
                                  [
                                    [y.colShipped, "shipped", "text-ink-900"],
                                    [y.paidOfShipped, "paid", "text-emerald-700"],
                                    [y.colPayIn, "payIn", "text-ink-600"],
                                  ] as const
                                ).map(([label, key, cls]) => (
                                  <tr key={key}>
                                    <td className="whitespace-nowrap pr-4 py-1 text-ink-500">{label}</td>
                                    {r.months.map((m, mi) => (
                                      <td key={mi} className={`whitespace-nowrap px-2 py-1 text-right ${cls}`}>
                                        {m[key] ? formatCompactMoney(m[key], locale) : "·"}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <p className="py-10 text-center text-sm text-ink-400">{t.common.noData}</p>}
        </div>
        {rows.length > limit && (
          <div className="mt-4 flex justify-center gap-2">
            <button onClick={() => setLimit((l) => l + 100)} className="rounded-full bg-surface px-4 py-2 text-sm text-ink-700 hover:bg-brand-50">
              {y.showMore} (+100)
            </button>
            <button onClick={() => setLimit(rows.length)} className="rounded-full bg-surface px-4 py-2 text-sm text-ink-700 hover:bg-brand-50">
              {y.showAll} ({rows.length})
            </button>
          </div>
        )}
        <p className="mt-4 text-xs text-ink-400">{y.footnote}</p>
      </Card>
    </div>
  );
}
