"use client";

import { Fragment, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search, ChevronUp, ChevronDown, Download, ChevronRight } from "lucide-react";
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

interface Row {
  idx: number;
  id: string;
  name: string;
  stateName: string;
  shipments: number;
  shipped: number;
  onTime: number;
  onTimePct: number;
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

export function YearlyReportView({ data, years }: { data: YearlyReportData; years: number[] }) {
  const { t, locale } = useLanguage();
  const y = t.yearly;
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const lastMonth = Math.min(11, new Date(Date.UTC(data.year, 0, 1) + (data.daysElapsed - 1) * 86_400_000).getUTCMonth());
  const [fromMonth, setFromMonth] = useState(0);
  const [toMonth, setToMonth] = useState(lastMonth);
  const [deadline, setDeadline] = useState(30);
  const [segment, setSegment] = useState<SegmentFilter>("customer");
  const [status, setStatus] = useState("");
  const [debtFilter, setDebtFilter] = useState<DebtFilter>("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("shipped");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [limit, setLimit] = useState(100);
  const [open, setOpen] = useState<number | null>(null);

  const money = (v: number) => formatMoney(v, locale);
  const statuses = useMemo(
    () => [...new Set(data.agents.map((a) => a.stateName).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [data.agents]
  );

  const todayDay = data.daysElapsed - 1;
  const rows = useMemo<Row[]>(() => {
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
      if (due > 0 && todayDay - day > deadline) r.overdue += due;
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
      r.avgDays = r.dayWeight > 0 ? r.daySum / r.dayWeight : null;
      list.push(r);
    }
    const mul = sortDir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name) * mul;
      if (sortKey === "avgDays") {
        const av = a.avgDays ?? (sortDir === "asc" ? Infinity : -Infinity);
        const bv = b.avgDays ?? (sortDir === "asc" ? Infinity : -Infinity);
        return (av - bv) * mul;
      }
      return (a[sortKey] - b[sortKey]) * mul || b.shipped - a.shipped;
    });
  }, [data, fromMonth, toMonth, deadline, segment, status, debtFilter, query, sortKey, sortDir, todayDay]);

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

  const onSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir(k === "name" ? "asc" : "desc");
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
      y.colShipped,
      y.colOnTime,
      y.colOnTimePct,
      y.colLate,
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
        num(r.shipped),
        num(r.onTime),
        (r.onTimePct * 100).toFixed(0),
        num(r.late),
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

      {/* filters */}
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs text-ink-500">
            <span>{y.period}</span>
            <div className="flex items-center gap-1">
              <select value={fromMonth} onChange={(e) => setFromMonth(Math.min(Number(e.target.value), toMonth))} className={`${selectCls} w-full bg-surface shadow-none`}>
                {monthNames.map((m, i) => (
                  <option key={i} value={i}>
                    {m}
                  </option>
                ))}
              </select>
              <span>—</span>
              <select value={toMonth} onChange={(e) => setToMonth(Math.max(Number(e.target.value), fromMonth))} className={`${selectCls} w-full bg-surface shadow-none`}>
                {monthNames.map((m, i) => (
                  <option key={i} value={i}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </label>
          <label className="space-y-1 text-xs text-ink-500">
            <span>{y.deadline}</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={365}
                value={deadline}
                onChange={(e) => setDeadline(Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
                className={`${selectCls} w-20 bg-surface shadow-none`}
              />
              <span className="mr-1">{y.days}</span>
              {DEADLINE_PRESETS.map((d) => (
                <button
                  key={d}
                  onClick={() => setDeadline(d)}
                  className={`rounded-full px-2 py-1 text-xs ${deadline === d ? "bg-brand-500 text-white" : "bg-surface text-ink-500 hover:text-ink-900"}`}
                >
                  {d}
                </button>
              ))}
            </div>
          </label>
          <label className="space-y-1 text-xs text-ink-500">
            <span>{y.segment}</span>
            <div className="flex gap-1">
              <select value={segment} onChange={(e) => setSegment(e.target.value as SegmentFilter)} className={`${selectCls} w-full bg-surface shadow-none`}>
                <option value="customer">{y.segCustomers}</option>
                <option value="supplier">{y.segSuppliers}</option>
                <option value="employee">{y.segEmployees}</option>
                <option value="all">{t.common.all}</option>
              </select>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${selectCls} w-full bg-surface shadow-none`}>
                <option value="">{y.allStatuses}</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </label>
          <label className="space-y-1 text-xs text-ink-500">
            <span>{y.debtFilter}</span>
            <select value={debtFilter} onChange={(e) => setDebtFilter(e.target.value as DebtFilter)} className={`${selectCls} w-full bg-surface shadow-none`}>
              <option value="all">{t.common.all}</option>
              <option value="debt">{y.onlyDebtors}</option>
              <option value="clean">{y.onlyClean}</option>
            </select>
          </label>
        </div>
        <p className="mt-3 text-xs text-ink-400">{y.deadlineNote.replace("{n}", String(deadline))}</p>
      </Card>

      {/* totals */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={y.statCounterparties} value={formatNumber(rows.length, locale)} sub={`${formatNumber(totals.shipments, locale)} ${y.shipmentsWord}`} />
        <Stat label={y.colShipped} value={formatCompactMoney(totals.shipped, locale)} sub={t.common.sum} />
        <Stat
          label={y.colOnTime}
          value={totals.shipped > 0 ? pct(totals.onTime / totals.shipped) : "—"}
          sub={formatCompactMoney(totals.onTime, locale)}
          tone="good"
        />
        <Stat label={y.colLate} value={formatCompactMoney(totals.late, locale)} sub={totals.shipped > 0 ? pct(totals.late / totals.shipped) : undefined} />
        <Stat
          label={y.colDebt}
          value={formatCompactMoney(totals.debt, locale)}
          sub={`${y.colOverdue}: ${formatCompactMoney(totals.overdue, locale)}`}
          tone="bad"
        />
        <Stat label={y.colPayIn} value={formatCompactMoney(totals.payIn, locale)} sub={`${formatNumber(totals.payCount, locale)} ${y.paymentsWord}`} />
      </div>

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
            <option value="shipped:asc">{y.quickLowBuyers}</option>
            <option value="onTimePct:desc">{y.quickBestPayers}</option>
            <option value="onTimePct:asc">{y.quickWorstPayers}</option>
            <option value="debt:desc">{y.quickTopDebt}</option>
            <option value="shipments:desc">{y.quickMostShipments}</option>
            <option value="payCount:desc">{y.quickMostPayments}</option>
            <option value="avgDays:desc">{y.quickSlowest}</option>
            {/* keeps the select in sync when a column header sets some other order */}
            {![
              "shipped:desc", "shipped:asc", "onTimePct:desc", "onTimePct:asc", "debt:desc", "shipments:desc", "payCount:desc", "avgDays:desc",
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
          <table className="w-full min-w-[1200px] text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-ink-400">
                <th className="px-2 pb-2 text-left font-medium">#</th>
                <SortHeader label={y.colName} k="name" align="left" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colShipments} k="shipments" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colShipped} k="shipped" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colOnTime} k="onTime" sortKey={sortKey} sortDir={sortDir} onSort={onSort} hint={y.deadlineNote.replace("{n}", String(deadline))} />
                <SortHeader label="%" k="onTimePct" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                <SortHeader label={y.colLate} k="late" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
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
                const pctTone = r.onTimePct >= 0.8 ? "bg-emerald-500" : r.onTimePct >= 0.5 ? "bg-amber-500" : "bg-rose-500";
                return (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer hover:bg-surface/60" onClick={() => setOpen(open === r.idx ? null : r.idx)}>
                      <td className="px-2 py-2.5 text-ink-400">{i + 1}</td>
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
                      <td className="px-2 py-2.5 text-right text-emerald-600">{money(r.onTime)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <div className="ml-auto flex w-20 items-center justify-end gap-1.5">
                          <div className="h-1.5 w-10 overflow-hidden rounded-full bg-surface">
                            <div className={`h-full ${pctTone}`} style={{ width: `${Math.round(r.onTimePct * 100)}%` }} />
                          </div>
                          <span className="text-xs font-semibold text-ink-700">{pct(r.onTimePct)}</span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right text-amber-600">{r.late > 0 ? money(r.late) : "—"}</td>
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
                        <td colSpan={13} className="px-2 py-3">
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
