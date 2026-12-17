import "server-only";
import { buildFilter, fetchAllRows } from "./moysklad";
import { momentFrom, momentTo, todayYmd } from "./tashkent";
import { cached } from "./cache";
import { getCounterparties, type CounterpartySegment } from "./reports";

/**
 * Yearly report by counterparty. The server sends every shipment of the year in a compact
 * form together with the dated payments linked to it, so the page can re-cut the numbers
 * instantly (months, payment deadline, segment, status) without another MoySklad round trip.
 *
 * MoySklad shipments here carry no planned payment date, so "paid on time" is measured against
 * a deadline in days that the user picks on the page.
 */

export interface YearlyAgent {
  id: string;
  name: string;
  segment: CounterpartySegment;
  stateName: string;
  /** Current MoySklad balance (all time): negative = they owe us. */
  balance: number;
}

/**
 * One shipment: [agentIndex, day of year (0 = 1 Jan), sum, paid, returned, payments].
 * `payments` is a list of [days after the shipment, linked sum] for payments linked to it.
 * `paid` is MoySklad's own payedSum; it can exceed the dated payments when money was linked
 * some other way (e.g. through an order), that part counts as paid but never as on time.
 */
export type YearlyDemand = [number, number, number, number, number, [number, number][]];

/** One incoming payment (bank or cash) in the year: [agentIndex, day of year, sum]. */
export type YearlyPayment = [number, number, number];

export interface YearlyReportData {
  year: number;
  /** Days of the year that have passed (365/366 for a closed year). */
  daysElapsed: number;
  today: string;
  agents: YearlyAgent[];
  demands: YearlyDemand[];
  payments: YearlyPayment[];
}

interface Ref {
  meta: { href: string; type?: string };
}

interface DemandRow {
  id: string;
  moment: string;
  sum: number;
  payedSum?: number;
  agent?: Ref;
}

interface PaymentRow {
  id: string;
  moment: string;
  sum: number;
  agent?: Ref;
  operations?: { meta: { href: string; type?: string }; linkedSum?: number }[];
}

interface ReturnRow {
  moment: string;
  sum: number;
  demand?: Ref;
}

const DAY_MS = 86_400_000;
export const YEARLY_FIRST_YEAR = 2024;

function idFromHref(href: string): string {
  return href.split("/").pop() ?? href;
}

function dayIndex(ymd: string, yearStart: string): number {
  return Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${yearStart}T00:00:00Z`)) / DAY_MS);
}

/** A valid year from `?y=`, defaulting to the current one. */
export function yearParam(raw: string | undefined): number {
  const current = Number(todayYmd().slice(0, 4));
  const y = Number(raw);
  return Number.isInteger(y) && y >= YEARLY_FIRST_YEAR && y <= current ? y : current;
}

export function getYearlyReport(year: number): Promise<YearlyReportData> {
  const today = todayYmd();
  // A closed year changes only through late payments and returns: refresh it a few times a day.
  const closed = Number(today.slice(0, 4)) > year;
  return cached(`yearly-cp:v1:${year}`, () => buildYearlyReport(year, today), closed ? 6 * 60 * 60 : undefined);
}

async function buildYearlyReport(year: number, today: string): Promise<YearlyReportData> {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const last = end < today ? end : today;
  const yearFilter = buildFilter([`moment>=${momentFrom(start)}`, `moment<=${momentTo(last)}`]);
  // Payments and returns for this year's shipments keep coming after 31 Dec: read them up to today.
  const sinceFilter = buildFilter([`moment>=${momentFrom(start)}`, `moment<=${momentTo(today)}`]);

  const [demands, paymentins, cashins, returns, counterparties] = await Promise.all([
    fetchAllRows<DemandRow>("entity/demand", { filter: yearFilter }, 50000),
    fetchAllRows<PaymentRow>("entity/paymentin", { filter: sinceFilter }, 50000),
    fetchAllRows<PaymentRow>("entity/cashin", { filter: sinceFilter }, 50000),
    fetchAllRows<ReturnRow>("entity/salesreturn", { filter: sinceFilter }, 50000).catch(() => [] as ReturnRow[]),
    getCounterparties(),
  ]);

  const cpById = new Map(counterparties.map((c) => [c.id, c]));
  const agents: YearlyAgent[] = [];
  const agentIndex = new Map<string, number>();
  const agentOf = (ref: Ref | undefined): number => {
    if (!ref || (ref.meta.type && ref.meta.type !== "counterparty")) return -1;
    const id = idFromHref(ref.meta.href);
    let i = agentIndex.get(id);
    if (i === undefined) {
      const c = cpById.get(id);
      i = agents.length;
      agents.push({
        id,
        name: c?.name ?? id,
        segment: c?.segment ?? "customer",
        stateName: c?.stateName?.trim() ?? "",
        balance: c?.balance ?? 0,
      });
      agentIndex.set(id, i);
    }
    return i;
  };

  const demandDay = new Map<string, string>();
  for (const d of demands) demandDay.set(d.id, d.moment.slice(0, 10));

  // Dated payments per shipment.
  const linked = new Map<string, [number, number][]>();
  const payments: YearlyPayment[] = [];
  for (const p of [...paymentins, ...cashins]) {
    const pDay = p.moment.slice(0, 10);
    for (const op of p.operations ?? []) {
      const opType = op.meta.type ?? op.meta.href.split("/").slice(-2)[0];
      if (opType !== "demand" || !op.linkedSum) continue;
      const dId = idFromHref(op.meta.href);
      const dDay = demandDay.get(dId);
      if (!dDay) continue;
      const after = Math.max(0, dayIndex(pDay, dDay));
      const list = linked.get(dId) ?? [];
      list.push([after, op.linkedSum]);
      linked.set(dId, list);
    }
    if (pDay > end) continue;
    const a = agentOf(p.agent);
    if (a >= 0) payments.push([a, dayIndex(pDay, start), p.sum]);
  }

  const returned = new Map<string, number>();
  for (const r of returns) {
    if (!r.demand) continue;
    const dId = idFromHref(r.demand.meta.href);
    returned.set(dId, (returned.get(dId) ?? 0) + r.sum);
  }

  const out: YearlyDemand[] = [];
  for (const d of demands) {
    const a = agentOf(d.agent);
    if (a < 0) continue;
    const events = (linked.get(d.id) ?? []).sort((x, y) => x[0] - y[0]);
    out.push([a, dayIndex(d.moment.slice(0, 10), start), d.sum, d.payedSum ?? 0, returned.get(d.id) ?? 0, events]);
  }

  return {
    year,
    daysElapsed: dayIndex(last, start) + 1,
    today,
    agents,
    demands: out,
    payments,
  };
}
