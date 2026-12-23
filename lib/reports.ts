import "server-only";
import { buildFilter, entityHref, fetchAllRows, msGet, type MsListResponse } from "./moysklad";
import { dayOf, momentFrom, momentTo, lastMonths, todayYmd, daysAgoYmd, hoursAgoMoment } from "./tashkent";
import { cached, cachedStable } from "./cache";

// ---------- shared types ----------

interface MetaRef {
  meta: { href: string };
  name?: string;
}

interface DemandRow {
  id: string;
  moment: string;
  sum: number;
  name: string;
  agent?: MetaRef;
}

interface CashoutRow {
  id: string;
  moment: string;
  sum: number;
  description?: string;
  expenseItem?: { meta: { href: string } };
}

interface ExpenseItemRow {
  id: string;
  name: string;
}

function idFromHref(href: string): string {
  return href.split("/").pop() ?? href;
}

// MoySklad silently stops resolving `expand` once `limit` exceeds ~100, so for
// cashout lists (which can run into the thousands) we resolve category names
// ourselves via a small separate lookup instead of relying on expand.
let expenseItemNamesCache: Map<string, string> | null = null;
async function getExpenseItemNames(): Promise<Map<string, string>> {
  if (expenseItemNamesCache) return expenseItemNamesCache;
  const rows = await fetchAllRows<ExpenseItemRow>("entity/expenseitem", {}, 1000);
  expenseItemNamesCache = new Map(rows.map((r) => [r.id, r.name]));
  return expenseItemNamesCache;
}

function categoryName(row: CashoutRow, names: Map<string, string>): string {
  const href = row.expenseItem?.meta.href;
  if (!href) return "Boshqa";
  return names.get(idFromHref(href)) ?? "Boshqa";
}

// Goods purchases are already reflected in COGS (sellCostSum from the profit
// report), so counting them again under operating expenses would double them up.
function isGoodsPurchaseCategory(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("закуп") || n.includes("покупк") || n.includes("xarid") || n.includes("zakup");
}

// "Перемещение" (transfer) is money moving between the company's own accounts
// (card <-> cash), not money leaving the business — it must never be counted
// as an expense.
function isTransferCategory(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("перемещен") || n.includes("ko'chirish") || n.includes("kochirish");
}

function isNonExpenseCategory(name: string): boolean {
  return isGoodsPurchaseCategory(name) || isTransferCategory(name);
}

interface ProfitByProductRow {
  assortment: { name: string; code?: string };
  sellQuantity: number;
  sellSum: number;
  sellCostSum: number;
  /** Returns from buyers in the period, at the price they were sold and at their cost. */
  returnQuantity?: number;
  returnSum?: number;
  returnCostSum?: number;
  /** MoySklad's own (sellSum - sellCostSum) - (returnSum - returnCostSum). */
  profit: number;
  margin: number;
}

export interface ProfitItem {
  name: string;
  qty: number;
  sales: number;
  cost: number;
}

/**
 * Gross profit of a profit-by-product report, worked out step by step so every figure on screen
 * adds up: returned goods come off both the sales and the cost, exactly as MoySklad's own
 * `profit` does. Using the gross sales with the return-adjusted profit (as before) put the two
 * on different bases and understated the margin.
 */
export interface ProfitBreakdown {
  /** Shipped to buyers, at the selling price. */
  grossSales: number;
  /** Came back from buyers, at the price they were sold. */
  returns: number;
  /** grossSales - returns. The "Savdo (tushum)" figure. */
  revenue: number;
  /** Purchase cost of what was shipped. */
  grossCost: number;
  /** Purchase cost of what came back (it is back in stock, so it is not a cost). */
  returnsCost: number;
  /** grossCost - returnsCost. */
  cogs: number;
  /** revenue - cogs. */
  profit: number;
  /** profit / revenue. */
  margin: number;
  /** Sold with no purchase cost in MoySklad: the whole price shows up as profit. */
  noCost: { count: number; sales: number; items: ProfitItem[] };
  /** Sold for less than their purchase cost. */
  belowCost: { count: number; loss: number; items: ProfitItem[] };
}

const PROFIT_ITEMS_LIMIT = 50;

export function profitBreakdown(rows: ProfitByProductRow[]): ProfitBreakdown {
  let grossSales = 0;
  let returns = 0;
  let grossCost = 0;
  let returnsCost = 0;
  const noCost: ProfitItem[] = [];
  const belowCost: ProfitItem[] = [];
  for (const r of rows) {
    grossSales += r.sellSum;
    returns += r.returnSum ?? 0;
    grossCost += r.sellCostSum;
    returnsCost += r.returnCostSum ?? 0;
    if (r.sellSum <= 0) continue;
    const item = { name: r.assortment.name, qty: r.sellQuantity, sales: r.sellSum, cost: r.sellCostSum };
    if (r.sellCostSum <= 0) noCost.push(item);
    else if (r.sellCostSum > r.sellSum) belowCost.push(item);
  }
  const revenue = grossSales - returns;
  const cogs = grossCost - returnsCost;
  const profit = revenue - cogs;
  noCost.sort((a, b) => b.sales - a.sales);
  belowCost.sort((a, b) => b.cost - b.sales - (a.cost - a.sales));
  return {
    grossSales,
    returns,
    revenue,
    grossCost,
    returnsCost,
    cogs,
    profit,
    margin: revenue > 0 ? profit / revenue : 0,
    noCost: {
      count: noCost.length,
      sales: noCost.reduce((t, i) => t + i.sales, 0),
      items: noCost.slice(0, PROFIT_ITEMS_LIMIT),
    },
    belowCost: {
      count: belowCost.length,
      loss: belowCost.reduce((t, i) => t + i.cost - i.sales, 0),
      items: belowCost.slice(0, PROFIT_ITEMS_LIMIT),
    },
  };
}

interface CounterpartyReportRow {
  counterparty: { id: string; name: string; phone?: string };
  demandsCount: number;
  demandsSum: number;
  averageReceipt: number;
  firstDemandDate?: string | null;
  lastDemandDate: string | null;
  balance: number;
}

// ---------- helpers ----------

function dateRangeFilter(from: string, to: string) {
  return buildFilter([`moment>=${momentFrom(from)}`, `moment<=${momentTo(to)}`]);
}

// Expenses can be recorded as either a cash outflow (entity/cashout) or a bank
// outgoing payment (entity/paymentout) — both are real expenses in MoySklad's own
// "Платежи" list, so anything reading expenses must pull both or it silently
// undercounts categories that are usually paid by card/bank transfer.
async function listCashOutflows(from: string, to: string): Promise<CashoutRow[]> {
  const [cashouts, paymentouts] = await Promise.all([
    fetchAllRows<CashoutRow>("entity/cashout", { filter: dateRangeFilter(from, to) }),
    fetchAllRows<CashoutRow>("entity/paymentout", { filter: dateRangeFilter(from, to) }).catch(
      () => [] as CashoutRow[]
    ),
  ]);
  return [...cashouts, ...paymentouts].sort((a, b) => (a.moment < b.moment ? 1 : -1));
}

async function listDemands(from: string, to: string): Promise<DemandRow[]> {
  return fetchAllRows<DemandRow>("entity/demand", {
    filter: dateRangeFilter(from, to),
    order: "moment,desc",
  });
}

// ---------- dashboard ----------

export interface MonthlyPLRow {
  label: string; // "YYYY-MM"
  revenue: number;
  cogs: number; // cost of goods sold (sellCostSum) — revenue - cogs = grossProfit
  grossProfit: number;
  netProfit: number;
  expenses: number; // operating expenses (excludes goods purchases, already in COGS)
  expensesByCategory: { category: string; sum: number }[];
}

export interface DashboardData {
  todaySalesSum: number;
  todaySalesCount: number;
  monthRevenueSum: number;
  monthShipmentsCount: number;
  monthShipmentsSum: number;
  monthExpensesSum: number;
  cashBalance: number;
  salesByDay: { day: string; sum: number; count: number }[];
  topProducts: { name: string; qty: number; sum: number }[];
  topCustomers: { id: string; name: string; sum: number; count: number }[];
  expensesByCategory: { category: string; sum: number }[];
  // P&L
  monthCostSum: number;
  grossProfit: number;
  grossMargin: number;
  operatingExpensesSum: number;
  netProfit: number;
  netMargin: number;
}

/**
 * Per-product profit report for one calendar month. MoySklad takes 10-20s to
 * build each of these, and a finished month never changes, so past months are
 * cached for a day (shared by the dashboard, net-profit and month-end reports)
 * while the running month keeps the normal short TTL.
 */
const CLOSED_MONTH_TTL_SECONDS = 30 * 24 * 60 * 60;

type MonthRange = { label: string; start: string; end: string };

/**
 * Cached per-month profit report. A failed fetch rejects (and so is retried
 * next time) instead of resolving to [] — an empty result would be cached as
 * real data.
 */
/** Keeps only the fields the reports read, so a busy month stays far below the 2 MB cache limit. */
function trimProfitRows(rows: ProfitByProductRow[]): ProfitByProductRow[] {
  return rows.map((r) => ({
    assortment: { name: r.assortment.name, code: r.assortment.code },
    sellQuantity: r.sellQuantity,
    sellSum: r.sellSum,
    sellCostSum: r.sellCostSum,
    returnQuantity: r.returnQuantity,
    returnSum: r.returnSum,
    returnCostSum: r.returnCostSum,
    profit: r.profit,
    margin: r.margin,
  }));
}

function getMonthProfitRowsStrict(m: MonthRange): Promise<ProfitByProductRow[]> {
  const fetchRows = () =>
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(m.start),
      momentTo: momentTo(m.end),
    }).then(trimProfitRows);
  return m.end < todayYmd()
    ? cachedStable(`profit-month:${m.label}`, fetchRows, CLOSED_MONTH_TTL_SECONDS)
    : cached(`profit-month:${m.label}`, fetchRows);
}

function getMonthProfitRows(m: MonthRange): Promise<ProfitByProductRow[]> {
  return getMonthProfitRowsStrict(m).catch(() => [] as ProfitByProductRow[]);
}

export const DASHBOARD_TREND_MONTHS = 12;

/**
 * One month of the dashboard's 12-month trend (index 0 = oldest). The chart
 * asks for each month in its own request (see MonthlyPLSection): building all
 * 12 in one request takes ~90s cold — past the serverless time limit — and a
 * request cut off mid-way leaves MoySklad's one-at-a-time queue busy, so the
 * retry hangs too. One month is a few seconds and is cached on its own
 * (a finished month for 30 days).
 */
export function getDashboardMonthPL(index: number): Promise<MonthlyPLRow> {
  const m = lastMonths(DASHBOARD_TREND_MONTHS)[index];
  if (!m) return Promise.reject(new Error("invalid month"));
  const build = () => buildMonthPL(m);
  return m.end < todayYmd()
    ? cachedStable(`month-pl:v2:${m.label}`, build, CLOSED_MONTH_TTL_SECONDS)
    : cached(`month-pl:v2:${m.label}`, build);
}

async function buildMonthPL(m: MonthRange): Promise<MonthlyPLRow> {
  const [profitRows, opexRows, expenseItemNames] = await Promise.all([
    getMonthProfitRowsStrict(m),
    listCashOutflows(m.start, m.end),
    getExpenseItemNames(),
  ]);

  let expenses = 0;
  const byCategory = new Map<string, number>();
  for (const r of opexRows) {
    const cat = categoryName(r, expenseItemNames);
    if (isNonExpenseCategory(cat)) continue;
    expenses += r.sum;
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + r.sum);
  }

  const { revenue, cogs, profit: grossProfit } = profitBreakdown(profitRows);
  return {
    label: m.label,
    revenue,
    cogs,
    grossProfit,
    netProfit: grossProfit - expenses,
    expenses,
    expensesByCategory: [...byCategory.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([category, sum]) => ({ category, sum })),
  };
}

// ---------- month-end summary (Telegram, last day of the month) ----------

export interface MonthlyComparisonReport {
  currentLabel: string; // "YYYY-MM"
  revenue: number;
  revenueChangePct: number | null;
  expenses: number;
  expensesChangePct: number | null;
  profit: number;
  profitChangePct: number | null;
  qtySold: number;
  qtySoldChangePct: number | null;
}

/** Percent change from `prev` to `cur`; null when `prev` is 0 (no baseline to compare against). */
function pctChange(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/**
 * This calendar month vs the previous one — revenue, expenses (all cash
 * outflows excluding transfers, same as the dashboard's "Bu oy xarajat"),
 * net profit (gross profit minus operating expenses, same as the dashboard's
 * "Sof foyda"), and units sold, each with its month-over-month % change.
 */
export async function getMonthlyComparisonReport(): Promise<MonthlyComparisonReport> {
  const [prevMonth, curMonth] = lastMonths(2);
  const [profitByMonth, cashoutsByMonth, expenseItemNames] = await Promise.all([
    Promise.all(
      [prevMonth, curMonth].map((m) =>
        getMonthProfitRows(m)
      )
    ),
    Promise.all([prevMonth, curMonth].map((m) => listCashOutflows(m.start, m.end))),
    getExpenseItemNames(),
  ]);

  const summarize = (profitRows: ProfitByProductRow[], cashouts: CashoutRow[]) => {
    const { revenue, profit: grossProfit } = profitBreakdown(profitRows);
    const qtySold = profitRows.reduce((s, r) => s + Math.max(r.sellQuantity, 0), 0);
    let expenses = 0;
    let operatingExpenses = 0;
    for (const c of cashouts) {
      const cat = categoryName(c, expenseItemNames);
      if (isTransferCategory(cat)) continue;
      expenses += c.sum;
      if (!isNonExpenseCategory(cat)) operatingExpenses += c.sum;
    }
    return { revenue, expenses, profit: grossProfit - operatingExpenses, qtySold };
  };

  const prev = summarize(profitByMonth[0], cashoutsByMonth[0]);
  const cur = summarize(profitByMonth[1], cashoutsByMonth[1]);

  return {
    currentLabel: curMonth.label,
    revenue: cur.revenue,
    revenueChangePct: pctChange(cur.revenue, prev.revenue),
    expenses: cur.expenses,
    expensesChangePct: pctChange(cur.expenses, prev.expenses),
    profit: cur.profit,
    profitChangePct: pctChange(cur.profit, prev.profit),
    qtySold: cur.qtySold,
    qtySoldChangePct: pctChange(cur.qtySold, prev.qtySold),
  };
}

export function getDashboardData(todayYmd: string, monthStartYmd: string): Promise<DashboardData> {
  return cached(`dashboard:v2:${todayYmd}:${monthStartYmd}`, () => getDashboardDataImpl(todayYmd, monthStartYmd));
}

async function getDashboardDataImpl(todayYmd: string, monthStartYmd: string): Promise<DashboardData> {
  const [monthDemands, monthCashouts, moneyReport, expenseItemNames, counterpartyMeta, profitRows, monthMoneyInSum] =
    await Promise.all([
      listDemands(monthStartYmd, todayYmd),
      listCashOutflows(monthStartYmd, todayYmd),
      msGet<{ money: { balance: number } }>("report/dashboard/money", {
        momentFrom: momentFrom(todayYmd),
        momentTo: momentTo(todayYmd),
      }).catch(() => ({ money: { balance: 0 } })),
      getExpenseItemNames(),
      getCounterpartyMeta(),
      // Same cache entry as the trend chart's current month: one slow report, not two.
      getMonthProfitRows(lastMonths(1)[0]),
      getMoneyInSum(monthStartYmd, todayYmd),
    ]);

  const todayDemands = monthDemands.filter((d) => dayOf(d.moment) === todayYmd);

  const byDayMap = new Map<string, { sum: number; count: number }>();
  for (const d of monthDemands) {
    const day = dayOf(d.moment);
    const cur = byDayMap.get(day) ?? { sum: 0, count: 0 };
    cur.sum += d.sum;
    cur.count += 1;
    byDayMap.set(day, cur);
  }
  const salesByDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, v]) => ({ day, ...v }));

  const productMap = new Map<string, { qty: number; sum: number }>();
  // top products this month, from the profit-by-product report (already aggregated server-side)
  for (const r of profitRows) {
    productMap.set(r.assortment.name, { qty: r.sellQuantity, sum: r.sellSum });
  }
  const topProducts = [...productMap.entries()]
    .sort((a, b) => b[1].sum - a[1].sum)
    .slice(0, 6)
    .map(([name, v]) => ({ name, ...v }));

  // Top revenue-bringing customers this month — excludes suppliers/employees,
  // same restriction as the CRM ABC analysis (a "customer" ranking shouldn't
  // include money paid to/through the business's own staff or vendors).
  const customerAgg = new Map<string, { sum: number; count: number }>();
  for (const d of monthDemands) {
    const href = d.agent?.meta.href;
    if (!href) continue;
    const id = idFromHref(href);
    const seg = counterpartyMeta.get(id)?.segment;
    if (seg === "supplier" || seg === "employee") continue;
    const cur = customerAgg.get(id) ?? { sum: 0, count: 0 };
    cur.sum += d.sum;
    cur.count += 1;
    customerAgg.set(id, cur);
  }
  const topCustomers = [...customerAgg.entries()]
    .sort((a, b) => b[1].sum - a[1].sum)
    .slice(0, 6)
    .map(([id, v]) => ({ id, name: counterpartyMeta.get(id)?.name ?? id, ...v }));

  const expenseMap = new Map<string, number>();
  let monthExpensesSum = 0;
  let operatingExpensesSum = 0;
  for (const c of monthCashouts) {
    const cat = categoryName(c, expenseItemNames);
    // Transfers between the company's own accounts (card <-> cash) are never spending.
    if (isTransferCategory(cat)) continue;
    monthExpensesSum += c.sum;
    if (!isNonExpenseCategory(cat)) {
      operatingExpensesSum += c.sum;
      // Goods purchases are COGS, already reflected in the P&L above — leave them
      // out of the category breakdown so it matches the Expenses page.
      expenseMap.set(cat, (expenseMap.get(cat) ?? 0) + c.sum);
    }
  }
  const expensesByCategory = [...expenseMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, sum]) => ({ category, sum }));

  // P&L: derived from the profit-by-product report so revenue/cost/profit stay
  // internally consistent (report/dashboard/money's own figures can diverge slightly).
  const { revenue: plRevenue, cogs: monthCostSum, profit: grossProfit } = profitBreakdown(profitRows);
  const grossMargin = plRevenue > 0 ? grossProfit / plRevenue : 0;
  const netProfit = grossProfit - operatingExpensesSum;
  const netMargin = plRevenue > 0 ? netProfit / plRevenue : 0;

  return {
    todaySalesSum: todayDemands.reduce((s, d) => s + d.sum, 0),
    todaySalesCount: todayDemands.length,
    monthRevenueSum: monthMoneyInSum,
    monthShipmentsCount: monthDemands.length,
    monthShipmentsSum: monthDemands.reduce((s, d) => s + d.sum, 0),
    monthExpensesSum,
    cashBalance: moneyReport.money?.balance ?? 0,
    monthCostSum,
    grossProfit,
    grossMargin,
    operatingExpensesSum,
    netProfit,
    netMargin,
    salesByDay,
    topProducts,
    topCustomers,
    expensesByCategory,
  };
}

// ---------- product analytics ----------

export interface ProductAnalyticsRow {
  name: string;
  code?: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
}

export interface StockValueRow {
  name: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
  currentStock: number;
  stockValue: number;
}

export interface DeadStockRow {
  name: string;
  currentStock: number;
  qty6mo: number;
  stockValue: number;
}

export interface WeeklyDeclineRow {
  name: string;
  prevWeekQty: number;
  thisWeekQty: number;
  change: number;
}

export interface AnalyticsData {
  topSold: ProductAnalyticsRow[];
  abc: (ProductAnalyticsRow & { share: number; cumulative: number; group: "A" | "B" | "C" })[];
  abcSummary: { group: "A" | "B" | "C"; count: number; revenueShare: number }[];
  abcTotalRevenue: number;
  stockValue: StockValueRow[];
  deadStock6mo: DeadStockRow[];
  declining: WeeklyDeclineRow[];
}

export function getAnalyticsData(from: string, to: string): Promise<AnalyticsData> {
  return cached(`analytics:${from}:${to}`, () => getAnalyticsDataImpl(from, to));
}

export interface StockSnapshotRow {
  name: string;
  stock: number;
  /** Ordered from suppliers but not yet received. */
  inTransit?: number;
  price: number;
}

/**
 * The full-catalog `report/stock/all` snapshot doesn't depend on any period, so
 * analytics, warehouse, and company-health all share one cached fetch instead of
 * each re-pulling the whole catalog (previously up to 3 independent 5-page fetches
 * per cache warm-up, which was the main cause of slow first loads).
 */
function getStockSnapshot(): Promise<StockSnapshotRow[]> {
  // Trimmed to the fields used: the raw rows (~2 KB each) were already 1.8 MB, right at the data
  // cache's 2 MB per-entry limit. Over it, Vercel silently skips caching and every page re-fetches.
  return cached("stock-snapshot:v2", () =>
    fetchAllRows<StockSnapshotRow>("report/stock/all", {}, 5000)
      .then((rows) => rows.map((r) => ({ name: r.name, stock: r.stock, inTransit: r.inTransit, price: r.price })))
      .catch(() => [] as StockSnapshotRow[])
  );
}

// `report/stock/all` leaves out products sitting at exactly zero unless asked with
// quantityMode=all — which is precisely what out-of-stock and reorder checks need.
const INCLUDE_ZERO_STOCK = { filter: "quantityMode=all" };

function fetchFullStock(): Promise<StockSnapshotRow[]> {
  return fetchAllRows<StockSnapshotRow>("report/stock/all", INCLUDE_ZERO_STOCK, 10000)
    .then((rows) => rows.map((r) => ({ name: r.name, stock: r.stock, inTransit: r.inTransit, price: r.price })))
    .catch(() => [] as StockSnapshotRow[]);
}

/**
 * Like `getStockSnapshot`, but including zero-stock products — for the out-of-stock
 * and what-to-buy lists. Kept separate so analytics/warehouse views don't suddenly
 * fill up with long-gone catalog items. Trimmed to the fields used, to stay well
 * inside the data cache's per-entry size limit.
 */
function getFullStockSnapshot(): Promise<StockSnapshotRow[]> {
  return cached("stock-snapshot-full", fetchFullStock);
}

async function getAnalyticsDataImpl(from: string, to: string): Promise<AnalyticsData> {
  const sixMonthsAgo = lastMonths(6)[0].start;
  const today = todayYmd();
  const thisWeekFrom = daysAgoYmd(6);
  const prevWeekFrom = daysAgoYmd(13);
  const prevWeekTo = daysAgoYmd(7);

  const [rows, stockRows, rows6mo, thisWeekRows, prevWeekRows] = await Promise.all([
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(from),
      momentTo: momentTo(to),
    }),
    getStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(sixMonthsAgo),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(thisWeekFrom),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(prevWeekFrom),
      momentTo: momentTo(prevWeekTo),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const mapped: ProductAnalyticsRow[] = rows
    .filter((r) => r.sellQuantity > 0)
    .map((r) => ({
      name: r.assortment.name,
      code: r.assortment.code,
      qty: r.sellQuantity,
      revenue: r.sellSum,
      cost: r.sellCostSum,
      profit: r.profit,
      margin: r.margin,
    }));

  const topSold = [...mapped].sort((a, b) => b.qty - a.qty);

  const totalRevenue = mapped.reduce((s, r) => s + r.revenue, 0);
  const sortedByRevenue = [...mapped].sort((a, b) => b.revenue - a.revenue);
  let cumulative = 0;
  const abc = sortedByRevenue.map((r) => {
    const share = totalRevenue > 0 ? r.revenue / totalRevenue : 0;
    cumulative += share;
    const group: "A" | "B" | "C" = cumulative <= 0.8 ? "A" : cumulative <= 0.95 ? "B" : "C";
    return { ...r, share, cumulative, group };
  });

  const abcSummary = (["A", "B", "C"] as const).map((group) => {
    const items = abc.filter((r) => r.group === group);
    return {
      group,
      count: items.length,
      revenueShare: items.reduce((s, r) => s + r.share, 0),
    };
  });

  // ----- money tied up in stock (current stock, at cost, regardless of period sales) -----
  const perfByName = new Map(mapped.map((r) => [r.name, r]));
  const stockValue: StockValueRow[] = stockRows
    .filter((r) => r.stock > 0)
    .map((r) => {
      const perf = perfByName.get(r.name);
      return {
        name: r.name,
        qty: perf?.qty ?? 0,
        revenue: perf?.revenue ?? 0,
        cost: perf?.cost ?? 0,
        profit: perf?.profit ?? 0,
        margin: perf?.margin ?? 0,
        currentStock: r.stock,
        stockValue: r.stock * r.price,
      };
    })
    .sort((a, b) => b.stockValue - a.stockValue);

  // ----- dead stock: in stock now, but not a single unit sold in the last 6 real months -----
  const qty6moByName = new Map<string, number>();
  for (const r of rows6mo) {
    if (r.sellQuantity <= 0) continue;
    qty6moByName.set(r.assortment.name, (qty6moByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }
  const deadStock6mo: DeadStockRow[] = stockRows
    .filter((r) => r.stock > 0 && (qty6moByName.get(r.name) ?? 0) === 0)
    .map((r) => ({
      name: r.name,
      currentStock: r.stock,
      qty6mo: qty6moByName.get(r.name) ?? 0,
      stockValue: r.stock * r.price,
    }))
    .sort((a, b) => b.stockValue - a.stockValue);

  // ----- week-over-week decline: sold less this week (last 7 days) than the week before -----
  const thisWeekMap = new Map<string, number>();
  for (const r of thisWeekRows) {
    if (r.sellQuantity <= 0) continue;
    thisWeekMap.set(r.assortment.name, (thisWeekMap.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }
  const prevWeekMap = new Map<string, number>();
  for (const r of prevWeekRows) {
    if (r.sellQuantity <= 0) continue;
    prevWeekMap.set(r.assortment.name, (prevWeekMap.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }
  const declineNames = new Set([...thisWeekMap.keys(), ...prevWeekMap.keys()]);
  const declining: WeeklyDeclineRow[] = [...declineNames]
    .map((name) => {
      const prevWeekQty = prevWeekMap.get(name) ?? 0;
      const thisWeekQty = thisWeekMap.get(name) ?? 0;
      return { name, prevWeekQty, thisWeekQty, change: thisWeekQty - prevWeekQty };
    })
    .filter((r) => r.thisWeekQty < r.prevWeekQty)
    .sort((a, b) => a.change - b.change);

  return {
    topSold,
    abc,
    abcSummary,
    abcTotalRevenue: totalRevenue,
    stockValue,
    deadStock6mo,
    declining,
  };
}

// ---------- expenses ----------

export interface ExpensesData {
  total: number;
  revenue: number;
  opexToRevenue: number;
  budgetAvg: number;
  budgetUsage: number;
  byCategory: { category: string; sum: number }[];
  byDay: { day: string; sum: number }[];
  categoryDaily: { category: string; days: { day: string; sum: number }[] }[];
  recent: { id: string; moment: string; sum: number; category: string; description: string }[];
}

export function getExpensesData(from: string, to: string): Promise<ExpensesData> {
  return cached(`expenses:${from}:${to}`, () => getExpensesDataImpl(from, to));
}

/** Average monthly OPEX (goods purchases excluded) over the last 6 real calendar months, used as a rough budget line. */
async function getOpexBudgetAvg(): Promise<number> {
  const months = lastMonths(6);
  const [rows, expenseItemNames] = await Promise.all([
    listCashOutflows(months[0].start, months[months.length - 1].end),
    getExpenseItemNames(),
  ]);
  const byMonth = new Map<string, number>();
  for (const r of rows) {
    const cat = categoryName(r, expenseItemNames);
    if (isNonExpenseCategory(cat)) continue;
    const month = dayOf(r.moment).slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + r.sum);
  }
  const sum = [...byMonth.values()].reduce((s, v) => s + v, 0);
  return sum / months.length;
}

async function getExpensesDataImpl(from: string, to: string): Promise<ExpensesData> {
  const [rows, expenseItemNames, periodDemands, budgetAvg] = await Promise.all([
    listCashOutflows(from, to),
    getExpenseItemNames(),
    listDemands(from, to),
    getOpexBudgetAvg(),
  ]);
  const revenue = periodDemands.reduce((s, d) => s + d.sum, 0);

  const byCategoryMap = new Map<string, number>();
  const byDayMap = new Map<string, number>();
  const byCategoryDayMap = new Map<string, Map<string, number>>();
  let total = 0;
  for (const r of rows) {
    const cat = categoryName(r, expenseItemNames);
    // Goods purchases are COGS, not an operating expense — same exclusion as the
    // dashboard's P&L, so this page's totals and category breakdown don't double-count them.
    if (isNonExpenseCategory(cat)) continue;
    const day = dayOf(r.moment);
    byCategoryMap.set(cat, (byCategoryMap.get(cat) ?? 0) + r.sum);
    byDayMap.set(day, (byDayMap.get(day) ?? 0) + r.sum);
    const dayMap = byCategoryDayMap.get(cat) ?? new Map<string, number>();
    dayMap.set(day, (dayMap.get(day) ?? 0) + r.sum);
    byCategoryDayMap.set(cat, dayMap);
    total += r.sum;
  }

  const byCategory = [...byCategoryMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, sum]) => ({ category, sum }));

  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, sum]) => ({ day, sum }));

  const dayLabels = byDay.map((d) => d.day);
  const categoryDaily = byCategory.map(({ category }) => {
    const dayMap = byCategoryDayMap.get(category) ?? new Map<string, number>();
    return { category, days: dayLabels.map((day) => ({ day, sum: dayMap.get(day) ?? 0 })) };
  });

  const recent = rows.slice(0, 100).map((r) => ({
    id: r.id,
    moment: r.moment,
    sum: r.sum,
    category: categoryName(r, expenseItemNames),
    description: r.description ?? "",
  }));

  return {
    total,
    revenue,
    opexToRevenue: revenue > 0 ? total / revenue : 0,
    budgetAvg,
    budgetUsage: budgetAvg > 0 ? total / budgetAvg : 0,
    byCategory,
    byDay,
    categoryDaily,
    recent,
  };
}

// ---------- CRM / counterparties ----------

export type CounterpartySegment = "customer" | "supplier" | "employee";

export interface CounterpartyRow {
  id: string;
  name: string;
  phone: string;
  demandsCount: number;
  demandsSum: number;
  averageReceipt: number;
  /** Date of the customer's very first shipment ever — tells a brand-new customer from one coming back. */
  firstDemandDate: string | null;
  lastDemandDate: string | null;
  balance: number;
  segment: CounterpartySegment;
  stateName?: string;
}

interface CounterpartyEntityRow {
  id: string;
  name: string;
  state?: { meta: { href: string } };
}

/**
 * Counterparties are segmented by their MoySklad "state" (a free-text pipeline
 * status like "Поставшик" or "Сатрудник" — account-specific, typo and all).
 * Everything that isn't tagged supplier/employee is a customer, whether it's
 * a pharmacy, hospital, wholesaler, or medical-equipment buyer.
 */
function classifySegment(stateName: string | undefined): CounterpartySegment {
  if (!stateName) return "customer";
  const n = stateName.toLowerCase();
  if (n.includes("постав")) return "supplier";
  if (n.includes("сотруд") || n.includes("сатруд")) return "employee";
  return "customer";
}

interface CounterpartyMeta {
  name: string;
  segment: CounterpartySegment;
  stateName?: string;
}

async function getCounterpartyMeta(): Promise<Map<string, CounterpartyMeta>> {
  const [rows, meta] = await Promise.all([
    fetchAllRows<CounterpartyEntityRow>("entity/counterparty", {}, 5000),
    msGet<{ states: { id: string; name: string }[] }>("entity/counterparty/metadata", {}),
  ]);
  const stateNames = new Map(meta.states.map((s) => [s.id, s.name]));
  const result = new Map<string, CounterpartyMeta>();
  for (const r of rows) {
    const stateId = r.state?.meta.href ? idFromHref(r.state.meta.href) : undefined;
    const stateName = stateId ? stateNames.get(stateId) : undefined;
    result.set(r.id, { name: r.name, segment: classifySegment(stateName), stateName });
  }
  return result;
}

/** MoySklad counterparty state name for a pharmacy ("Аптека") — see `isPharmacyDebtor`. */
const PHARMACY_STATE_NAME = "аптека";

/** Whether a counterparty's status is specifically "Аптека" (pharmacist/Aptekachi), not e.g. "Оптомшик" (wholesaler). */
function isPharmacyDebtor(c: { stateName?: string }): boolean {
  return c.stateName?.trim().toLowerCase() === PHARMACY_STATE_NAME;
}

export function getCounterparties(): Promise<CounterpartyRow[]> {
  return cached("counterparties", getCounterpartiesImpl);
}

async function getCounterpartiesImpl(): Promise<CounterpartyRow[]> {
  const [rows, meta] = await Promise.all([
    fetchAllRows<CounterpartyReportRow>("report/counterparty", {}, 2000),
    getCounterpartyMeta(),
  ]);
  return rows.map((r) => ({
    id: r.counterparty.id,
    name: r.counterparty.name,
    phone: r.counterparty.phone ?? "",
    demandsCount: r.demandsCount,
    demandsSum: r.demandsSum,
    averageReceipt: r.averageReceipt,
    firstDemandDate: r.firstDemandDate ?? null,
    lastDemandDate: r.lastDemandDate,
    balance: r.balance,
    segment: meta.get(r.counterparty.id)?.segment ?? "customer",
    stateName: meta.get(r.counterparty.id)?.stateName,
  }));
}

// ---------- supplier product breakdown ----------

export interface SupplierRow {
  id: string;
  name: string;
  balance: number;
}

/** Suppliers (counterparties tagged with the "Поставшик" state) for the picker in the warehouse supplier view. */
export async function getSuppliers(): Promise<SupplierRow[]> {
  const rows = await getCounterparties();
  return rows
    .filter((r) => r.segment === "supplier")
    .map((r) => ({ id: r.id, name: r.name, balance: r.balance }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface SupplierProductRow {
  name: string;
  stock: number;
  stockValue: number;
  lastCost: number;
  lastPurchaseDate: string;
  totalQtyPurchased: number;
  totalSumPurchased: number;
}

export interface SupplierProductsData {
  supplierId: string;
  supplierName: string;
  /** MoySklad counterparty balance: positive = we owe the supplier, negative = they owe us / we overpaid. */
  balance: number;
  rows: SupplierProductRow[];
}

interface SupplyPositionExpandedRow {
  quantity: number;
  price: number;
  assortment?: { name: string };
}

interface SupplyWithPositionsRow {
  id: string;
  moment: string;
  positions?: { rows: SupplyPositionExpandedRow[] };
}

// MoySklad silently stops resolving `expand` once a list request's `limit` exceeds
// ~100 (same constraint noted for cashout lists above), so приемка (supply) documents
// for a supplier are paged at 100/request with positions inlined via expand — far
// cheaper than fetching each document's positions individually.
const SUPPLIER_SUPPLY_PAGE_LIMIT = 100;

async function fetchSupplierSupplies(supplierId: string): Promise<SupplyWithPositionsRow[]> {
  return fetchAllRows<SupplyWithPositionsRow>(
    "entity/supply",
    {
      filter: buildFilter([`agent=${entityHref("counterparty", supplierId)}`]),
      expand: "positions,positions.assortment",
    },
    10000,
    SUPPLIER_SUPPLY_PAGE_LIMIT
  );
}

export function getSupplierProducts(supplierId: string): Promise<SupplierProductsData> {
  return cached(`supplier-products:${supplierId}:${todayYmd()}`, () => getSupplierProductsImpl(supplierId));
}

async function getSupplierProductsImpl(supplierId: string): Promise<SupplierProductsData> {
  const [supplies, stockRows, suppliers] = await Promise.all([
    fetchSupplierSupplies(supplierId),
    getStockSnapshot(),
    getSuppliers(),
  ]);

  const supplier = suppliers.find((s) => s.id === supplierId);

  const agg = new Map<string, { qty: number; sum: number; lastCost: number; lastMoment: string }>();
  for (const s of supplies) {
    for (const p of s.positions?.rows ?? []) {
      const name = p.assortment?.name;
      if (!name) continue;
      const existing = agg.get(name) ?? { qty: 0, sum: 0, lastCost: 0, lastMoment: "" };
      existing.qty += p.quantity;
      existing.sum += p.quantity * p.price;
      if (s.moment > existing.lastMoment) {
        existing.lastMoment = s.moment;
        existing.lastCost = p.price;
      }
      agg.set(name, existing);
    }
  }

  const stockByName = new Map(stockRows.map((r) => [r.name, r.stock]));

  const rows: SupplierProductRow[] = [...agg.entries()]
    .map(([name, v]) => {
      const stock = stockByName.get(name) ?? 0;
      return {
        name,
        stock,
        stockValue: stock * v.lastCost,
        lastCost: v.lastCost,
        lastPurchaseDate: v.lastMoment,
        totalQtyPurchased: v.qty,
        totalSumPurchased: v.sum,
      };
    })
    .sort((a, b) => b.totalSumPurchased - a.totalSumPurchased);

  return {
    supplierId,
    supplierName: supplier?.name ?? "",
    balance: supplier?.balance ?? 0,
    rows,
  };
}

// ---------- CRM / ABC customer analysis ----------

export interface CustomerAbcRow {
  id: string;
  name: string;
  revenue: number;
  share: number;
  cumulative: number;
  group: "A" | "B" | "C";
}

export interface CustomerAbcData {
  from: string;
  to: string;
  rows: CustomerAbcRow[];
  totalRevenue: number;
  summary: { group: "A" | "B" | "C"; count: number; revenueShare: number }[];
}

export function getCustomerAbc(from: string, to: string): Promise<CustomerAbcData> {
  return cached(`customer-abc:${from}:${to}`, () => getCustomerAbcImpl(from, to));
}

async function getCustomerAbcImpl(from: string, to: string): Promise<CustomerAbcData> {
  const [demands, meta] = await Promise.all([
    fetchAllRows<DemandRow>("entity/demand", { filter: dateRangeFilter(from, to) }, 20000),
    getCounterpartyMeta(),
  ]);

  const revenueById = new Map<string, number>();
  for (const d of demands) {
    const href = d.agent?.meta.href;
    if (!href) continue;
    const id = idFromHref(href);
    if (meta.get(id)?.segment === "supplier" || meta.get(id)?.segment === "employee") continue;
    revenueById.set(id, (revenueById.get(id) ?? 0) + d.sum);
  }

  const totalRevenue = [...revenueById.values()].reduce((s, v) => s + v, 0);
  const sorted = [...revenueById.entries()].sort((a, b) => b[1] - a[1]);
  let cumulative = 0;
  const rows: CustomerAbcRow[] = sorted.map(([id, revenue]) => {
    const share = totalRevenue > 0 ? revenue / totalRevenue : 0;
    cumulative += share;
    const group: "A" | "B" | "C" = cumulative <= 0.8 ? "A" : cumulative <= 0.95 ? "B" : "C";
    return { id, name: meta.get(id)?.name ?? id, revenue, share, cumulative, group };
  });

  const summary = (["A", "B", "C"] as const).map((group) => {
    const items = rows.filter((r) => r.group === group);
    return { group, count: items.length, revenueShare: items.reduce((s, r) => s + r.share, 0) };
  });

  return { from, to, rows, totalRevenue, summary };
}

// ---------- company debts ----------

export interface DebtsData {
  theyOweUs: CounterpartyRow[];
  weOweThem: CounterpartyRow[];
  totalDebtToUs: number;
  totalDebtByUs: number;
}

export async function getDebtsData(): Promise<DebtsData> {
  const rows = await getCounterparties();
  // MoySklad balance sign: negative => counterparty has been shipped more than paid (owes us).
  // positive => counterparty has paid more than shipped (we owe them / advance held).
  const theyOweUs = rows
    .filter((r) => r.balance < 0)
    .sort((a, b) => a.balance - b.balance);
  const weOweThem = rows
    .filter((r) => r.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  return {
    theyOweUs,
    weOweThem,
    totalDebtToUs: theyOweUs.reduce((s, r) => s + Math.abs(r.balance), 0),
    totalDebtByUs: weOweThem.reduce((s, r) => s + r.balance, 0),
  };
}

// ---------- product search + per-product forecast ----------

export interface ProductSearchResult {
  id: string;
  name: string;
  code?: string;
}

export function searchProducts(query: string): Promise<ProductSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return Promise.resolve([]);
  return cached(`product-search:${q.toLowerCase()}`, () => searchProductsImpl(q));
}

async function searchProductsImpl(query: string): Promise<ProductSearchResult[]> {
  interface ProductRow {
    id: string;
    name: string;
    code?: string;
  }
  const rows = await fetchAllRows<ProductRow>(
    "entity/product",
    { filter: buildFilter([`name~${query}`]) },
    20
  );
  return rows.map((r) => ({ id: r.id, name: r.name, code: r.code }));
}

export interface ModificationForecast {
  name: string;
  stock: number;
  history: { label: string; qty: number }[];
  forecast: { label: string; qty: number }[];
  historyTotalQty: number;
  forecastTotalQty: number;
}

export interface ProductForecastData {
  productName: string;
  currentStock: number;
  modifications: ModificationForecast[];
  history: { label: string; qty: number; sum: number }[];
  forecast: { label: string; qty: number }[];
  historyTotalQty: number;
  forecastTotalQty: number;
  suggestedPurchaseQty: number;
}

export function getProductForecast(
  productId: string,
  historyMonths = 12,
  forecastMonths = 12
): Promise<ProductForecastData> {
  return cached(`product-forecast:${productId}:${historyMonths}:${forecastMonths}`, () =>
    getProductForecastImpl(productId, historyMonths, forecastMonths)
  );
}

interface ProductDetailRow {
  id: string;
  name: string;
  variantsCount?: number;
}

interface VariantRow {
  id: string;
  name: string;
  characteristics?: { name: string; value: string }[];
}

interface FutureMonth {
  label: string;
  monthIndex: number;
}

function buildFutureMonths(count: number): FutureMonth[] {
  return Array.from({ length: count }).map((_, i) => {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() + i + 1, 1);
    return { label: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, monthIndex: d.getUTCMonth() };
  });
}

/**
 * Seasonal-naive forecast: a linear trend across the known months, shaped by each
 * calendar month's share of the average (its "season"). Approximate by design —
 * flagged as an estimate in the UI, not a guarantee. With less than a full year of
 * history, future months outside the covered calendar months fall back to neutral (1x).
 */
function seasonalTrendForecast(qtys: number[], historyMonthIndexes: number[], future: FutureMonth[]): number[] {
  const n = qtys.length;
  const avgQty = qtys.reduce((s, v) => s + v, 0) / (n || 1);
  const meanIdx = (n - 1) / 2;
  let num = 0;
  let den = 0;
  qtys.forEach((v, i) => {
    num += (i - meanIdx) * (v - avgQty);
    den += (i - meanIdx) ** 2;
  });
  const slope = den > 0 ? num / den : 0;
  const intercept = avgQty - slope * meanIdx;

  const seasonalIndex = new Map<number, number>();
  historyMonthIndexes.forEach((mi, i) => seasonalIndex.set(mi, avgQty > 0 ? qtys[i] / avgQty : 1));

  return future.map((f, i) => {
    const baseline = intercept + slope * (n + i);
    const seasonal = seasonalIndex.get(f.monthIndex) ?? 1;
    return Math.max(0, Math.round(baseline * seasonal));
  });
}

async function monthlySoldQty(assortmentHref: string, months: { start: string; end: string }[]): Promise<number[]> {
  const rows = await Promise.all(
    months.map((m) =>
      msGet<MsListResponse<ProfitByProductRow>>("report/profit/byvariant", {
        momentFrom: momentFrom(m.start),
        momentTo: momentTo(m.end),
        filter: buildFilter([`product=${assortmentHref}`]),
      }).catch(() => ({ rows: [] as ProfitByProductRow[] }))
    )
  );
  return rows.map((r) => r.rows[0]?.sellQuantity ?? 0);
}

async function getVariantStock(variantId: string): Promise<number> {
  const rows = await fetchAllRows<{ stock: number }>(
    "report/stock/all",
    { filter: buildFilter([`variant=${entityHref("variant", variantId)}`]) },
    5
  ).catch(() => []);
  return rows[0]?.stock ?? 0;
}

async function getProductForecastImpl(
  productId: string,
  historyMonths: number,
  forecastMonths: number
): Promise<ProductForecastData> {
  const href = entityHref("product", productId);
  const months = lastMonths(historyMonths);
  const monthIndexes = months.map((m) => m.monthIndex);
  const future = buildFutureMonths(forecastMonths);

  const detail = await msGet<ProductDetailRow>(`entity/product/${productId}`, {}).catch(
    () => null as ProductDetailRow | null
  );

  if (!detail?.variantsCount) {
    const [qtys, stockRows] = await Promise.all([
      monthlySoldQty(href, months),
      fetchAllRows<{ stock: number; name: string }>(
        "report/stock/all",
        { filter: buildFilter([`product=${href}`]) },
        5
      ).catch(() => []),
    ]);

    const history = months.map((m, i) => ({ label: m.label, qty: qtys[i], sum: 0 }));
    const forecastQtys = seasonalTrendForecast(qtys, monthIndexes, future);
    const forecast = future.map((f, i) => ({ label: f.label, qty: forecastQtys[i] }));
    const currentStock = stockRows[0]?.stock ?? 0;
    const historyTotalQty = qtys.reduce((s, v) => s + v, 0);
    const forecastTotalQty = forecastQtys.reduce((s, v) => s + v, 0);

    return {
      productName: detail?.name ?? stockRows[0]?.name ?? "",
      currentStock,
      modifications: [],
      history,
      forecast,
      historyTotalQty,
      forecastTotalQty,
      suggestedPurchaseQty: Math.max(0, Math.round(forecastTotalQty - currentStock)),
    };
  }

  // Has modifications: MoySklad tracks stock and sales per variant, not on the
  // parent product, so each modification gets its own history + forecast, and the
  // totals are simply summed across them.
  const variants = await fetchAllRows<VariantRow>(
    "entity/variant",
    { filter: buildFilter([`productid=${productId}`]) },
    200
  ).catch(() => []);

  const perVariant = await Promise.all(
    variants.map(async (v) => {
      const variantHref = entityHref("variant", v.id);
      const [qtys, stock] = await Promise.all([monthlySoldQty(variantHref, months), getVariantStock(v.id)]);
      const forecastQtys = seasonalTrendForecast(qtys, monthIndexes, future);
      const name = v.characteristics?.[0]?.value ?? v.name;
      const modification: ModificationForecast = {
        name,
        stock,
        history: months.map((m, i) => ({ label: m.label, qty: qtys[i] })),
        forecast: future.map((f, i) => ({ label: f.label, qty: forecastQtys[i] })),
        historyTotalQty: qtys.reduce((s, x) => s + x, 0),
        forecastTotalQty: forecastQtys.reduce((s, x) => s + x, 0),
      };
      return modification;
    })
  );

  perVariant.sort((a, b) => b.historyTotalQty - a.historyTotalQty);

  const history = months.map((m, i) => ({
    label: m.label,
    qty: perVariant.reduce((s, v) => s + v.history[i].qty, 0),
    sum: 0,
  }));
  const forecast = future.map((f, i) => ({
    label: f.label,
    qty: perVariant.reduce((s, v) => s + v.forecast[i].qty, 0),
  }));
  const currentStock = perVariant.reduce((s, v) => s + v.stock, 0);
  const historyTotalQty = perVariant.reduce((s, v) => s + v.historyTotalQty, 0);
  const forecastTotalQty = perVariant.reduce((s, v) => s + v.forecastTotalQty, 0);

  return {
    productName: detail.name,
    currentStock,
    modifications: perVariant,
    history,
    forecast,
    historyTotalQty,
    forecastTotalQty,
    suggestedPurchaseQty: Math.max(0, Math.round(forecastTotalQty - currentStock)),
  };
}

// ---------- company health ----------

type HealthFactor = "good" | "ok" | "bad";

export interface CompanyHealth {
  cashPosition: number;
  bankBalance: number;
  kassaBalance: number;
  debitorQarz: number;
  kreditorQarz: number;
  revenue: number;
  salesGrowth: number;
  averageCheck: number;
  grossProfit: number;
  grossMargin: number;
  netProfit: number;
  netMargin: number;
  stockValue: number;
  deadStockCount: number;
  deadStockValue: number;
  stockoutCount: number;
  topProfitable: { name: string; profit: number }[];
  lowMargin: { name: string; margin: number; qty: number }[];
  expiryDetectedCount: number;
  expiringSoonCount: number;
  expiringSoon: { name: string; year: number; month: number; stock: number }[];
  score: number;
  verdict: "good" | "average" | "bad";
  factors: {
    margin: HealthFactor;
    growth: HealthFactor;
    receivables: HealthFactor;
    deadStock: HealthFactor;
    stockouts: HealthFactor;
  };
}

function parseExpiryFromName(name: string): { year: number; month: number } | null {
  const m = name.match(/(\d{4})\.(\d{1,2})\)/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return { year, month };
}

export function getCompanyHealth(todayYmd: string, monthStartYmd: string): Promise<CompanyHealth> {
  return cached(`company-health:${todayYmd}:${monthStartYmd}`, () =>
    getCompanyHealthImpl(todayYmd, monthStartYmd)
  );
}

interface MoneySumRow {
  sum: number;
}

/**
 * Bank vs. cash-on-hand split, from all-time running totals — MoySklad's own
 * balance report only gives one combined figure. cashin/cashout are physical
 * cash (kassa); paymentin/paymentout are bank transfers.
 */
async function getCashBreakdown(): Promise<{ bankBalance: number; kassaBalance: number }> {
  const [cashin, cashout, paymentin, paymentout] = await Promise.all([
    fetchAllRows<MoneySumRow>("entity/cashin", {}, 20000),
    fetchAllRows<MoneySumRow>("entity/cashout", {}, 20000),
    fetchAllRows<MoneySumRow>("entity/paymentin", {}, 20000),
    fetchAllRows<MoneySumRow>("entity/paymentout", {}, 20000),
  ]);
  const sum = (rows: MoneySumRow[]) => rows.reduce((s, r) => s + r.sum, 0);
  return {
    kassaBalance: sum(cashin) - sum(cashout),
    bankBalance: sum(paymentin) - sum(paymentout),
  };
}

/**
 * Actual money received (bank + cash) in a date range — what "Bu oy tushum"
 * should show, as opposed to monthDemands' shipment sum which can include
 * unpaid/partially paid otgruzkas.
 */
async function getMoneyInSum(from: string, to: string): Promise<number> {
  const filter = buildFilter([`moment>=${momentFrom(from)}`, `moment<=${momentTo(to)}`]);
  const [paymentins, cashins] = await Promise.all([
    fetchAllRows<MoneySumRow>("entity/paymentin", { filter }, 20000).catch(() => [] as MoneySumRow[]),
    fetchAllRows<MoneySumRow>("entity/cashin", { filter }, 20000).catch(() => [] as MoneySumRow[]),
  ]);
  const sum = (rows: MoneySumRow[]) => rows.reduce((s, r) => s + r.sum, 0);
  return sum(paymentins) + sum(cashins);
}

/**
 * Average MTD-equivalent Net Profit (gross profit − OPEX) over the last 6 real
 * calendar months, used as a rough budget line. Doesn't depend on the caller's
 * selected from/to, so it's cached under its own key (by current month) —
 * otherwise every distinct Net Profit period would redundantly recompute it.
 */
function getNetProfitBudgetAvg(): Promise<number> {
  return cached(`net-profit-budget:${lastMonths(1)[0].label}`, getNetProfitBudgetAvgImpl);
}

async function getNetProfitBudgetAvgImpl(): Promise<number> {
  const months = lastMonths(6);
  const [profitByMonth, opexRows, expenseItemNames] = await Promise.all([
    Promise.all(
      months.map((m) =>
        getMonthProfitRows(m)
      )
    ),
    listCashOutflows(months[0].start, months[months.length - 1].end),
    getExpenseItemNames(),
  ]);

  const opexByMonth = new Map<string, number>();
  for (const r of opexRows) {
    const cat = categoryName(r, expenseItemNames);
    if (isNonExpenseCategory(cat)) continue;
    const month = dayOf(r.moment).slice(0, 7);
    opexByMonth.set(month, (opexByMonth.get(month) ?? 0) + r.sum);
  }

  const netProfits = months.map((m, i) => {
    const grossProfit = profitByMonth[i].reduce((s, r) => s + r.profit, 0);
    const opex = opexByMonth.get(m.label) ?? 0;
    return grossProfit - opex;
  });
  return netProfits.reduce((s, v) => s + v, 0) / months.length;
}

export interface NetProfitData {
  from: string;
  to: string;
  revenue: number;
  cogs: number;
  opex: number;
  grossProfit: number;
  grossMargin: number;
  netProfit: number;
  netMargin: number;
  budgetAvg: number;
  budgetUsage: number;
}

export function getNetProfitData(from: string, to: string): Promise<NetProfitData> {
  return cached(`net-profit:v2:${from}:${to}`, () => getNetProfitDataImpl(from, to));
}

async function getNetProfitDataImpl(from: string, to: string): Promise<NetProfitData> {
  const [profitRows, opexRows, expenseItemNames, budgetAvg] = await Promise.all([
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(from),
      momentTo: momentTo(to),
    }),
    listCashOutflows(from, to),
    getExpenseItemNames(),
    getNetProfitBudgetAvg(),
  ]);

  const { revenue, cogs, profit: grossProfit } = profitBreakdown(profitRows);
  const grossMargin = revenue > 0 ? grossProfit / revenue : 0;

  let opex = 0;
  for (const r of opexRows) {
    const cat = categoryName(r, expenseItemNames);
    if (isNonExpenseCategory(cat)) continue;
    opex += r.sum;
  }

  const netProfit = grossProfit - opex;
  const netMargin = revenue > 0 ? netProfit / revenue : 0;

  return {
    from,
    to,
    revenue,
    cogs,
    opex,
    grossProfit,
    grossMargin,
    netProfit,
    netMargin,
    budgetAvg,
    budgetUsage: budgetAvg !== 0 ? netProfit / budgetAvg : 0,
  };
}

async function getCompanyHealthImpl(todayYmd: string, monthStartYmd: string): Promise<CompanyHealth> {
  const threeMonthsAgo = lastMonths(3)[0].start;
  const prevMonth = lastMonths(2)[0];

  const [dashboard, debts, stockRows, profitRowsMonth, profitRows3mo, prevMonthDemands, cashBreakdown] =
    await Promise.all([
      getDashboardData(todayYmd, monthStartYmd),
      getDebtsData(),
      getStockSnapshot(),
      fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
        momentFrom: momentFrom(monthStartYmd),
        momentTo: momentTo(todayYmd),
      }),
      fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
        momentFrom: momentFrom(threeMonthsAgo),
        momentTo: momentTo(todayYmd),
      }),
      fetchAllRows<DemandRow>("entity/demand", {
        filter: dateRangeFilter(prevMonth.start, prevMonth.end),
      }),
      getCashBreakdown(),
    ]);

  const revenue = dashboard.monthRevenueSum;
  const daysElapsed = Number(todayYmd.slice(8, 10));
  const thisMonthDailyAvg = daysElapsed > 0 ? revenue / daysElapsed : 0;
  const prevMonthRevenue = prevMonthDemands.reduce((s, d) => s + d.sum, 0);
  const prevMonthDays = Number(prevMonth.end.slice(8, 10));
  const prevMonthDailyAvg = prevMonthDays > 0 ? prevMonthRevenue / prevMonthDays : 0;
  const salesGrowth = prevMonthDailyAvg > 0 ? (thisMonthDailyAvg - prevMonthDailyAvg) / prevMonthDailyAvg : 0;

  const averageCheck = dashboard.monthShipmentsCount > 0 ? revenue / dashboard.monthShipmentsCount : 0;

  const stockValue = stockRows.reduce((s, r) => s + r.stock * r.price, 0);

  const soldNames3mo = new Set(profitRows3mo.filter((r) => r.sellQuantity > 0).map((r) => r.assortment.name));
  const deadStockRows = stockRows.filter((r) => r.stock > 0 && !soldNames3mo.has(r.name));
  const deadStockCount = deadStockRows.length;
  const deadStockValue = deadStockRows.reduce((s, r) => s + r.stock * r.price, 0);
  const stockoutCount = stockRows.filter((r) => r.stock <= 0 && soldNames3mo.has(r.name)).length;

  const topProfitable = [...profitRowsMonth]
    .sort((a, b) => b.profit - a.profit)
    .slice(0, 5)
    .map((r) => ({ name: r.assortment.name, profit: r.profit }));
  const lowMargin = profitRowsMonth
    .filter((r) => r.sellQuantity > 0)
    .sort((a, b) => a.margin - b.margin)
    .slice(0, 5)
    .map((r) => ({ name: r.assortment.name, margin: r.margin, qty: r.sellQuantity }));

  const now = new Date();
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  const withExpiry = stockRows
    .filter((r) => r.stock > 0)
    .map((r) => ({ ...r, expiry: parseExpiryFromName(r.name) }))
    .filter((r): r is StockSnapshotRow & { expiry: { year: number; month: number } } => r.expiry !== null);
  const expiringSoon = withExpiry
    .filter((r) => {
      const monthsAway = (r.expiry.year - curYear) * 12 + (r.expiry.month - curMonth);
      return monthsAway >= 0 && monthsAway <= 6;
    })
    .map((r) => ({ name: r.name, year: r.expiry.year, month: r.expiry.month, stock: r.stock }));

  // Scoring is an automated heuristic to flag attention areas, not financial advice.
  let score = 0;
  let margin: HealthFactor;
  if (dashboard.netMargin > 0.15) {
    margin = "good";
    score += 2;
  } else if (dashboard.netMargin > 0) {
    margin = "ok";
    score += 1;
  } else {
    margin = "bad";
    score -= 2;
  }

  const growth: HealthFactor = salesGrowth >= 0 ? "good" : "bad";
  score += growth === "good" ? 1 : -1;

  const netReceivable = debts.totalDebtToUs - debts.totalDebtByUs;
  const receivables: HealthFactor = netReceivable > revenue * 2 ? "bad" : "good";
  score += receivables === "good" ? 1 : -1;

  const deadStock: HealthFactor = stockValue > 0 && deadStockValue > stockValue * 0.3 ? "bad" : "good";
  score += deadStock === "good" ? 1 : -1;

  const stockouts: HealthFactor = stockoutCount > 5 ? "bad" : "good";
  score += stockouts === "good" ? 1 : -1;

  const verdict: "good" | "average" | "bad" = score >= 3 ? "good" : score >= 0 ? "average" : "bad";

  return {
    cashPosition: dashboard.cashBalance,
    bankBalance: cashBreakdown.bankBalance,
    kassaBalance: cashBreakdown.kassaBalance,
    debitorQarz: debts.totalDebtToUs,
    kreditorQarz: debts.totalDebtByUs,
    revenue,
    salesGrowth,
    averageCheck,
    grossProfit: dashboard.grossProfit,
    grossMargin: dashboard.grossMargin,
    netProfit: dashboard.netProfit,
    netMargin: dashboard.netMargin,
    stockValue,
    deadStockCount,
    deadStockValue,
    stockoutCount,
    topProfitable,
    lowMargin,
    expiryDetectedCount: withExpiry.length,
    expiringSoonCount: expiringSoon.length,
    expiringSoon: expiringSoon.slice(0, 20),
    score,
    verdict,
    factors: { margin, growth, receivables, deadStock, stockouts },
  };
}

// ---------- warehouse ----------

/**
 * MoySklad doesn't carry a per-supplier lead time, so we assume a flat lead time
 * (days between placing and receiving a purchase order) for every SKU. Adjust here
 * if the real average lead time differs — it drives the reorder point / min / max levels.
 */
const WAREHOUSE_LEAD_TIME_DAYS = 14;
/** Assumed days between purchase order cycles, used to size the max-stock ceiling. */
const WAREHOUSE_ORDER_CYCLE_DAYS = 30;
/** Below this many days of stock left is still "normal"; above it, a moving SKU is flagged slow. */
const SLOW_MOVING_DAYS_THRESHOLD = 120;

export type WarehouseStatus = "normal" | "slow" | "dead" | "expiring";

export interface WarehouseRow {
  name: string;
  code?: string;
  stock: number;
  stockValue: number;
  qty30: number;
  avgDailySales: number;
  daysOfStockLeft: number | null;
  leadTimeDays: number;
  reorderPoint: number;
  minStock: number;
  maxStock: number;
  excessStock: number;
  status: WarehouseStatus;
  expiry: { year: number; month: number } | null;
}

export interface WarehouseData {
  rows: WarehouseRow[];
  summary: { status: WarehouseStatus; count: number; value: number }[];
  leadTimeDays: number;
}

export function getWarehouseData(): Promise<WarehouseData> {
  return cached(`warehouse:${todayYmd()}`, getWarehouseDataImpl);
}

function monthsUntil(expiry: { year: number; month: number }, todayYmdStr: string): number {
  const year = Number(todayYmdStr.slice(0, 4));
  const month = Number(todayYmdStr.slice(5, 7));
  return (expiry.year - year) * 12 + (expiry.month - month);
}

async function getWarehouseDataImpl(): Promise<WarehouseData> {
  const today = todayYmd();
  const from30 = daysAgoYmd(29);
  const sixMonthsAgo = lastMonths(6)[0].start;

  const [stockRows, rows30, rows6mo] = await Promise.all([
    getStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(from30),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(sixMonthsAgo),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const qty30ByName = new Map<string, number>();
  for (const r of rows30) {
    if (r.sellQuantity <= 0) continue;
    qty30ByName.set(r.assortment.name, (qty30ByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }
  const qty6moByName = new Map<string, number>();
  for (const r of rows6mo) {
    if (r.sellQuantity <= 0) continue;
    qty6moByName.set(r.assortment.name, (qty6moByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }

  const rows: WarehouseRow[] = stockRows
    .filter((r) => r.stock > 0)
    .map((r) => {
      const qty30 = qty30ByName.get(r.name) ?? 0;
      const qty6mo = qty6moByName.get(r.name) ?? 0;
      const avgDailySales = qty30 / 30;
      const daysOfStockLeft = avgDailySales > 0 ? r.stock / avgDailySales : null;

      const minStock = Math.ceil(avgDailySales * (WAREHOUSE_LEAD_TIME_DAYS / 2));
      const reorderPoint = Math.ceil(avgDailySales * WAREHOUSE_LEAD_TIME_DAYS) + minStock;
      const maxStock = reorderPoint + Math.ceil(avgDailySales * WAREHOUSE_ORDER_CYCLE_DAYS);
      const excessStock = Math.max(0, r.stock - maxStock);

      const expiry = parseExpiryFromName(r.name);
      const expiringSoon = expiry !== null && (() => {
        const away = monthsUntil(expiry, today);
        return away >= 0 && away <= 6;
      })();

      let status: WarehouseStatus;
      if (expiringSoon) status = "expiring";
      else if (qty6mo === 0) status = "dead";
      else if (daysOfStockLeft !== null && daysOfStockLeft > SLOW_MOVING_DAYS_THRESHOLD) status = "slow";
      else status = "normal";

      return {
        name: r.name,
        stock: r.stock,
        stockValue: r.stock * r.price,
        qty30,
        avgDailySales,
        daysOfStockLeft,
        leadTimeDays: WAREHOUSE_LEAD_TIME_DAYS,
        reorderPoint,
        minStock,
        maxStock,
        excessStock,
        status,
        expiry,
      };
    })
    .sort((a, b) => b.stockValue - a.stockValue);

  const summary = (["expiring", "dead", "slow", "normal"] as const).map((status) => {
    const items = rows.filter((r) => r.status === status);
    return { status, count: items.length, value: items.reduce((s, r) => s + r.stockValue, 0) };
  });

  return { rows, summary, leadTimeDays: WAREHOUSE_LEAD_TIME_DAYS };
}

// ---------- telegram alerts ----------

/**
 * A product needs restocking when it sold at least this many units in the last
 * 15 days AND current stock is less than that 15-day quantity — i.e. at the
 * recent pace, stock won't last another 15 days.
 */
const ALERT_QTY15_MIN = 10;

export interface RestockAlertRow {
  name: string;
  stock: number;
  qty15: number;
}

/** Well-selling products whose stock has fallen below their own last-15-days sales pace. */
export async function getRestockAlerts(): Promise<RestockAlertRow[]> {
  const today = todayYmd();
  const from15 = daysAgoYmd(14);
  const [stockRows, rows15] = await Promise.all([
    getFullStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(from15),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const qty15ByName = new Map<string, number>();
  for (const r of rows15) {
    if (r.sellQuantity <= 0) continue;
    qty15ByName.set(r.assortment.name, (qty15ByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }

  return stockRows
    .map((r) => ({ name: r.name, stock: r.stock, qty15: qty15ByName.get(r.name) ?? 0 }))
    .filter((r) => r.qty15 >= ALERT_QTY15_MIN && r.stock < r.qty15)
    .sort((a, b) => a.stock - b.stock);
}

const OUT_OF_STOCK_LOOKBACK_DAYS = 30;

export interface OutOfStockRecentSellerRow {
  name: string;
  stock: number;
  /** Units sold in the last 30 days (today included). */
  qty30: number;
  /** Units sold in the 30 days before that — for comparison. */
  qtyPrev30: number;
}

function sumSellQtyByName(rows: ProfitByProductRow[]): Map<string, number> {
  const byName = new Map<string, number>();
  for (const r of rows) {
    if (r.sellQuantity <= 0) continue;
    byName.set(r.assortment.name, (byName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }
  return byName;
}

/**
 * Products at zero (or negative) stock that still sold within the last 30 days, with
 * the previous 30 days' sales alongside — on-demand, via the bot's button.
 */
export async function getOutOfStockRecentSellers(): Promise<OutOfStockRecentSellerRow[]> {
  const today = todayYmd();
  const from30 = daysAgoYmd(OUT_OF_STOCK_LOOKBACK_DAYS - 1);
  const prevTo = daysAgoYmd(OUT_OF_STOCK_LOOKBACK_DAYS);
  const prevFrom = daysAgoYmd(OUT_OF_STOCK_LOOKBACK_DAYS * 2 - 1);
  const [stockRows, rows30, rowsPrev30] = await Promise.all([
    getFullStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(from30),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(prevFrom),
      momentTo: momentTo(prevTo),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const qty30ByName = sumSellQtyByName(rows30);
  const qtyPrev30ByName = sumSellQtyByName(rowsPrev30);

  return stockRows
    .filter((r) => r.stock <= 0)
    .map((r) => ({
      name: r.name,
      stock: r.stock,
      qty30: qty30ByName.get(r.name) ?? 0,
      qtyPrev30: qtyPrev30ByName.get(r.name) ?? 0,
    }))
    .filter((r) => r.qty30 > 0)
    .sort((a, b) => b.qty30 - a.qty30);
}

/**
 * Above this many units sold in the last 30 days, an out-of-stock item is urgent enough
 * for a push alert (same pace as the old 10-in-10-days rule).
 */
const URGENT_OUT_OF_STOCK_QTY30_MIN = 30;

/** Same as `getOutOfStockRecentSellers`, but only the fast movers worth a proactive push alert. */
export async function getUrgentOutOfStockAlerts(): Promise<OutOfStockRecentSellerRow[]> {
  const rows = await getOutOfStockRecentSellers();
  return rows.filter((r) => r.qty30 > URGENT_OUT_OF_STOCK_QTY30_MIN);
}

export interface YesterdaySoldOutOfStockRow {
  name: string;
  stock: number;
  qtyYesterday: number;
}

/**
 * Products at zero (or negative) stock today that still sold yesterday — catches a
 * fast-moving item running out overnight even when it hasn't sold enough over the
 * wider 30-day window to trip `getUrgentOutOfStockAlerts`. Meant for the daily
 * morning push, not the on-demand button.
 */
export async function getYesterdaySoldNowOutOfStock(): Promise<YesterdaySoldOutOfStockRow[]> {
  const yesterday = daysAgoYmd(1);
  const [stockRows, rowsYesterday] = await Promise.all([
    getFullStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(yesterday),
      momentTo: momentTo(yesterday),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const qtyByName = new Map<string, number>();
  for (const r of rowsYesterday) {
    if (r.sellQuantity <= 0) continue;
    qtyByName.set(r.assortment.name, (qtyByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }

  return stockRows
    .filter((r) => r.stock <= 0)
    .map((r) => ({ name: r.name, stock: r.stock, qtyYesterday: qtyByName.get(r.name) ?? 0 }))
    .filter((r) => r.qtyYesterday > 0)
    .sort((a, b) => b.qtyYesterday - a.qtyYesterday);
}

// ---------- purchase price rises (daily push) ----------

/** A purchase price jump bigger than this (5,000 so'm, in MoySklad's x100 minor unit) is worth flagging. */
const PRICE_RISE_MIN = 5000 * 100;
/** Supplies received within this many days are checked for a price jump. */
const PRICE_RISE_RECENT_DAYS = 30;
/** How far before the recent window to look for each product's previous purchase price. */
const PRICE_RISE_PRIOR_DAYS = 180;
/** Sales in this many days before the price-raising supply give the "old" sale price. */
const PRICE_RISE_SALES_BEFORE_DAYS = 60;
/** Bounds the per-product profit-report calls so the cron stays inside its time budget. */
const PRICE_RISE_MAX_CANDIDATES = 40;

interface SupplyPricePositionRow {
  price: number;
  assortment: { meta: { href: string; type: string } };
}

interface SupplyPriceRow {
  moment: string;
  agent?: { name: string };
  positions?: { rows: SupplyPricePositionRow[] };
}

interface SupplyReceipt {
  moment: string;
  price: number;
  supplier: string;
}

function fetchSuppliesWithPrices(from: string, to: string | null, withAgent: boolean): Promise<SupplyPriceRow[]> {
  const clauses = [`moment>=${from}`];
  if (to) clauses.push(`moment<${to}`);
  return fetchAllRows<SupplyPriceRow>(
    "entity/supply",
    { filter: buildFilter(clauses), expand: withAgent ? "agent,positions" : "positions", order: "moment,asc" },
    10000,
    SUPPLIER_SUPPLY_PAGE_LIMIT
  );
}

/** Each product's receipts (oldest first), keyed by product id. Only plain products — services/bundles have no stock price. */
function receiptsByProduct(supplies: SupplyPriceRow[]): Map<string, SupplyReceipt[]> {
  const byId = new Map<string, SupplyReceipt[]>();
  for (const s of supplies) {
    for (const p of s.positions?.rows ?? []) {
      if (p.assortment.meta.type !== "product" || p.price <= 0) continue;
      const id = idFromHref(p.assortment.meta.href);
      const list = byId.get(id) ?? [];
      list.push({ moment: s.moment, price: p.price, supplier: s.agent?.name ?? "" });
      byId.set(id, list);
    }
  }
  return byId;
}

/**
 * Last purchase price per product from supplies received before the recent window.
 * Older supplies never change, and paging them with positions is slow (~7s per 100
 * documents on this account), so the compact result is cached for a day.
 */
function getPriorLastSupplyPrices(): Promise<Record<string, SupplyReceipt>> {
  const recentFrom = daysAgoYmd(PRICE_RISE_RECENT_DAYS - 1);
  return cached(
    `prior-supply-prices:${recentFrom}`,
    async () => {
      const supplies = await fetchSuppliesWithPrices(
        momentFrom(daysAgoYmd(PRICE_RISE_RECENT_DAYS + PRICE_RISE_PRIOR_DAYS - 1)),
        momentFrom(recentFrom),
        false
      );
      const last: Record<string, SupplyReceipt> = {};
      for (const [id, receipts] of receiptsByProduct(supplies)) last[id] = receipts[receipts.length - 1];
      return last;
    },
    24 * 60 * 60
  );
}

/** "YYYY-MM-DD HH:mm:ss" `days` before a MoySklad moment, staying in the same (Tashkent wall-clock) frame. */
function momentMinusDays(moment: string, days: number): string {
  const d = new Date(`${moment.slice(0, 19).replace(" ", "T")}Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 19).replace("T", " ");
}

interface ProductSales {
  name: string;
  qty: number;
  avgPrice: number;
}

async function getProductSales(productId: string, from: string, to: string): Promise<ProductSales | null> {
  const rows = await fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
    momentFrom: from,
    momentTo: to,
    filter: `product=${entityHref("product", productId)}`,
  }).catch(() => [] as ProfitByProductRow[]);
  const qty = rows.reduce((s, r) => s + r.sellQuantity, 0);
  if (qty <= 0) return null;
  const sum = rows.reduce((s, r) => s + r.sellSum, 0);
  return { name: rows[0].assortment.name, qty, avgPrice: sum / qty };
}

export interface PurchasePriceRiseRow {
  name: string;
  supplier: string;
  /** Moment of the supply that brought the higher price. */
  moment: string;
  oldCost: number;
  newCost: number;
  /** Average sale price in the 60 days before that supply. */
  salePriceBefore: number;
  /** Average sale price since that supply. */
  salePriceAfter: number;
  qtySoldAfter: number;
}

/**
 * Products whose latest purchase (приемка) price, received within the last 30 days,
 * is more than 5,000 so'm above the one before it — but which have since been
 * shipped at (near) the old sale price: the average sale price after the supply
 * rose by less than those same 5,000 so'm. Products not sold since aren't listed —
 * there's no evidence yet that they're going out at the old price.
 */
export async function getPurchasePriceRises(): Promise<PurchasePriceRiseRow[]> {
  const [recentSupplies, prior] = await Promise.all([
    fetchSuppliesWithPrices(momentFrom(daysAgoYmd(PRICE_RISE_RECENT_DAYS - 1)), null, true),
    getPriorLastSupplyPrices(),
  ]);

  const candidates: { id: string; prev: SupplyReceipt; latest: SupplyReceipt }[] = [];
  for (const [id, receipts] of receiptsByProduct(recentSupplies)) {
    const latest = receipts[receipts.length - 1];
    const prev = receipts.length > 1 ? receipts[receipts.length - 2] : prior[id];
    if (prev && latest.price - prev.price > PRICE_RISE_MIN) candidates.push({ id, prev, latest });
  }
  candidates.sort((a, b) => b.latest.price - b.prev.price - (a.latest.price - a.prev.price));

  const now = momentTo(todayYmd());
  const rows = await Promise.all(
    candidates.slice(0, PRICE_RISE_MAX_CANDIDATES).map(async ({ id, prev, latest }) => {
      const supplyMoment = latest.moment.slice(0, 19);
      const [before, after] = await Promise.all([
        getProductSales(id, momentMinusDays(supplyMoment, PRICE_RISE_SALES_BEFORE_DAYS), supplyMoment),
        getProductSales(id, supplyMoment, now),
      ]);
      if (!before || !after || after.avgPrice - before.avgPrice >= PRICE_RISE_MIN) return null;
      return {
        name: after.name,
        supplier: latest.supplier,
        moment: latest.moment,
        oldCost: prev.price,
        newCost: latest.price,
        salePriceBefore: before.avgPrice,
        salePriceAfter: after.avgPrice,
        qtySoldAfter: after.qty,
      };
    })
  );
  return rows.filter((r): r is PurchasePriceRiseRow => r !== null);
}

// ---------- purchase plan (Telegram "🛒 Xarid rejasi" button) ----------

/** Sales window the purchase plan sizes orders against: buy enough for the next 15 days at the last 15 days' pace. */
const PURCHASE_PLAN_DAYS = 15;
/** Products that sold fewer than this in the window are too slow to plan around. */
const PURCHASE_PLAN_MIN_QTY = 5;

export interface PurchasePlanRow {
  name: string;
  qty15: number;
  stock: number;
  inTransit: number;
  /** Units to order so stock (plus what's already on the way) covers another 15 days. */
  toOrder: number;
  /** Days current stock lasts at the 15-day pace. */
  daysLeft: number;
  /** Estimated cost of `toOrder` at the product's current cost price (x100 minor unit). */
  orderCost: number;
}

/** What to buy and how much: products whose stock + in-transit won't cover another 15 days of sales. */
export async function getPurchasePlan(): Promise<PurchasePlanRow[]> {
  const today = todayYmd();
  const [stockRows, salesRows] = await Promise.all([
    getFullStockSnapshot(),
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(daysAgoYmd(PURCHASE_PLAN_DAYS - 1)),
      momentTo: momentTo(today),
    }).catch(() => [] as ProfitByProductRow[]),
  ]);

  const qtyByName = new Map<string, number>();
  for (const r of salesRows) {
    if (r.sellQuantity <= 0) continue;
    qtyByName.set(r.assortment.name, (qtyByName.get(r.assortment.name) ?? 0) + r.sellQuantity);
  }

  return stockRows
    .map((r) => {
      const qty15 = qtyByName.get(r.name) ?? 0;
      const stock = Math.max(0, r.stock);
      const inTransit = Math.max(0, r.inTransit ?? 0);
      const toOrder = Math.ceil(qty15 - stock - inTransit);
      return {
        name: r.name,
        qty15,
        stock: r.stock,
        inTransit,
        toOrder,
        daysLeft: qty15 > 0 ? stock / (qty15 / PURCHASE_PLAN_DAYS) : Infinity,
        orderCost: Math.max(0, toOrder) * r.price,
      };
    })
    .filter((r) => r.qty15 >= PURCHASE_PLAN_MIN_QTY && r.toOrder > 0)
    .sort((a, b) => a.daysLeft - b.daysLeft || b.qty15 - a.qty15);
}

/** Below this margin (as a fraction, e.g. 0.05 = 5%) a sold line item is flagged. */
const LOW_MARGIN_THRESHOLD = 0.05;

// Counterparties shipped to intentionally at (near) purchase cost — not a real
// low-margin problem, so excluded from the alert entirely.
const LOW_MARGIN_ALERT_EXCLUDED_AGENTS = ["uzum market"];

function isLowMarginAlertExcluded(agentName: string): boolean {
  const name = agentName.trim().toLowerCase();
  return LOW_MARGIN_ALERT_EXCLUDED_AGENTS.some((excluded) => name.includes(excluded));
}

export interface LowMarginItem {
  name: string;
  margin: number;
  sum: number;
  unitCost: number;
  unitPrice: number;
}

export interface LowMarginSaleRow {
  demandId: string;
  demandName: string;
  moment: string;
  agent: string;
  items: LowMarginItem[];
}

interface DemandPositionRow {
  id: string;
  quantity: number;
  price: number;
  assortment: { name: string; buyPrice?: { value: number } };
}

async function getDemandPositions(demandId: string): Promise<DemandPositionRow[]> {
  return fetchAllRows<DemandPositionRow>(`entity/demand/${demandId}/positions`, { expand: "assortment" }, 200);
}

interface SupplyPositionRow {
  price: number;
  assortment: { name: string };
}

async function getSupplyPositions(supplyId: string): Promise<SupplyPositionRow[]> {
  return fetchAllRows<SupplyPositionRow>(`entity/supply/${supplyId}/positions`, { expand: "assortment" }, 200);
}

// How many of the most recent приемка (Supply) documents to scan, at most, when
// resolving products' actual last-received price for the margin alert. Bounded so
// this can't crawl the entire purchase history and blow the cron's time budget —
// products that haven't been restocked more recently than this just fall back to
// the assortment's buyPrice field.
const SUPPLY_PRICE_LOOKBACK_DOCS = 60;

/**
 * MoySklad has no per-sale profit report (only aggregates by product/variant), so
 * margin here is computed line-by-line from each position's sale price against the
 * price actually paid on the product's most recent приемка (goods receipt) — not
 * the assortment's buyPrice field, which is a reference/plan price that can go
 * stale if the last purchase came in below (or above) it.
 *
 * Scans Supply documents newest-first and keeps the first (i.e. most recent) price
 * seen per product name, stopping once every needed name is resolved or the lookback
 * cap is hit. Falls back to buyPrice for anything not found within that window.
 */
async function getLatestSupplyPrices(names: Set<string>): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (names.size === 0) return result;
  const remaining = new Set(names);

  const supplies = await fetchAllRows<{ id: string }>(
    "entity/supply",
    { order: "moment,desc" },
    SUPPLY_PRICE_LOOKBACK_DOCS
  ).catch(() => [] as { id: string }[]);

  for (const s of supplies) {
    if (remaining.size === 0) break;
    const positions = await getSupplyPositions(s.id).catch(() => [] as SupplyPositionRow[]);
    for (const p of positions) {
      const name = p.assortment?.name;
      if (name && remaining.has(name)) {
        result.set(name, p.price);
        remaining.delete(name);
      }
    }
  }
  return result;
}

/** Sales in the last `sinceHours` containing at least one line item sold at ≤10% margin. */
export async function getLowMarginSalesAlerts(sinceHours: number): Promise<LowMarginSaleRow[]> {
  const demands = await fetchAllRows<DemandRow>(
    "entity/demand",
    { filter: buildFilter([`moment>=${hoursAgoMoment(sinceHours)}`]), expand: "agent" },
    500
  );

  const candidates = await Promise.all(
    demands
      .filter((d) => !isLowMarginAlertExcluded(d.agent?.name ?? ""))
      .map(async (d) => ({ d, positions: await getDemandPositions(d.id).catch(() => [] as DemandPositionRow[]) }))
  );

  const names = new Set<string>();
  for (const { positions } of candidates) {
    for (const p of positions) {
      if (p.price > 0 && p.assortment?.name) names.add(p.assortment.name);
    }
  }
  const supplyPrices = await getLatestSupplyPrices(names);

  const results: LowMarginSaleRow[] = [];
  for (const { d, positions } of candidates) {
    const items: LowMarginItem[] = positions
      .map((p) => ({ p, unitCost: supplyPrices.get(p.assortment?.name) ?? p.assortment?.buyPrice?.value }))
      .filter((x): x is { p: DemandPositionRow; unitCost: number } => x.p.price > 0 && x.unitCost !== undefined)
      .map(({ p, unitCost }) => ({
        name: p.assortment.name,
        margin: (p.price - unitCost) / p.price,
        sum: p.price * p.quantity,
        unitCost,
        unitPrice: p.price,
      }))
      .filter((p) => p.margin <= LOW_MARGIN_THRESHOLD);
    if (items.length > 0) {
      results.push({ demandId: d.id, demandName: d.name, moment: d.moment, agent: d.agent?.name ?? "", items });
    }
  }
  return results;
}

// How far back to look for the sale that might have just emptied a product's stock.
// Wide enough to survive webhook retries/lag; narrow enough to only cover "just now".
const JUST_SOLD_OUT_LOOKBACK_HOURS = 1 / 3; // 20 minutes

export interface JustSoldOutRow {
  name: string;
  stock: number;
}

/**
 * Products sold within the last ~20 minutes that are now at zero (or negative)
 * stock — meant for an immediate, per-sale push the moment a product runs out,
 * as opposed to the daily digest in `getOutOfStockRecentSellers`.
 */
export async function getJustSoldOutProducts(): Promise<JustSoldOutRow[]> {
  const demands = await fetchAllRows<DemandRow>(
    "entity/demand",
    { filter: buildFilter([`moment>=${hoursAgoMoment(JUST_SOLD_OUT_LOOKBACK_HOURS)}`]) },
    200
  );
  if (demands.length === 0) return [];

  const soldNames = new Set<string>();
  for (const d of demands) {
    const positions = await getDemandPositions(d.id).catch(() => [] as DemandPositionRow[]);
    for (const p of positions) {
      if (p.quantity > 0) soldNames.add(p.assortment.name);
    }
  }
  if (soldNames.size === 0) return [];

  // Bypasses the shared 15-minute stock cache: the whole point of this check is
  // "is it at zero right now", so a stale cached snapshot would defeat it.
  const stockRows = await fetchFullStock();
  return stockRows
    .filter((r) => soldNames.has(r.name) && r.stock <= 0)
    .map((r) => ({ name: r.name, stock: r.stock }));
}

// ---------- warehouse money (Telegram "💰 Ombor puli" button) ----------

export type StockValueBucket = "fast" | "normal" | "slow" | "dead";

/** Below this many days of stock left, a product is about to run out. */
const FAST_RUNNING_OUT_DAYS = 15;
/** 150–180 days of stock left is "selling slowly"; beyond 180 (or never sold) is effectively dead. */
const SLOW_DAYS_MIN = 150;
const SLOW_DAYS_MAX = 180;

export const STOCK_BUCKET_LABELS: Record<StockValueBucket, string> = {
  fast: "🔴 Tez tugayotgan",
  normal: "🟢 Normal",
  slow: "🟡 Sekin sotilayotgan",
  dead: "🔴 Juda sekin / o'lik zaxira",
};

function classifyStockBucket(daysOfStockLeft: number | null): StockValueBucket {
  if (daysOfStockLeft === null || daysOfStockLeft > SLOW_DAYS_MAX) return "dead";
  if (daysOfStockLeft >= SLOW_DAYS_MIN) return "slow";
  if (daysOfStockLeft < FAST_RUNNING_OUT_DAYS) return "fast";
  return "normal";
}

export interface StockBucketSummary {
  bucket: StockValueBucket;
  label: string;
  value: number;
}

export interface StockMoneyData {
  totalValue: number;
  buckets: StockBucketSummary[];
}

/** Current stock value (at cost*price from the stock report), split into how fast each product is moving. */
export async function getStockMoneyData(): Promise<StockMoneyData> {
  const { rows } = await getWarehouseData();
  const totals = new Map<StockValueBucket, number>([
    ["fast", 0],
    ["normal", 0],
    ["slow", 0],
    ["dead", 0],
  ]);
  let totalValue = 0;
  for (const r of rows) {
    const bucket = classifyStockBucket(r.daysOfStockLeft);
    totals.set(bucket, (totals.get(bucket) ?? 0) + r.stockValue);
    totalValue += r.stockValue;
  }
  const buckets = (["fast", "normal", "slow", "dead"] as const).map((bucket) => ({
    bucket,
    label: STOCK_BUCKET_LABELS[bucket],
    value: totals.get(bucket) ?? 0,
  }));
  return { totalValue, buckets };
}

export interface StockBucketProductRow {
  name: string;
  stock: number;
  stockValue: number;
  qty30: number;
  daysOfStockLeft: number | null;
}

/** Products within one stock-speed bucket, for the bot's drill-down list — biggest money tied up first. */
export async function getStockBucketProducts(bucket: StockValueBucket): Promise<StockBucketProductRow[]> {
  const { rows } = await getWarehouseData();
  return rows
    .filter((r) => classifyStockBucket(r.daysOfStockLeft) === bucket)
    .map((r) => ({ name: r.name, stock: r.stock, stockValue: r.stockValue, qty30: r.qty30, daysOfStockLeft: r.daysOfStockLeft }))
    .sort((a, b) => b.stockValue - a.stockValue);
}

/** Below this margin (as a fraction, e.g. 0.15 = 15%), a product is flagged in the on-demand "low margin products" list. */
const LOW_MARGIN_PRODUCT_THRESHOLD = 0.15;
const LOW_MARGIN_PRODUCT_LOOKBACK_DAYS = 30;

export interface LowMarginProductRow {
  name: string;
  margin: number;
  qty: number;
}

/** Products sold in the last 30 days at an overall margin below 15% (MoySklad's own costed margin, not a per-line approximation). */
export async function getLowMarginProducts(): Promise<LowMarginProductRow[]> {
  const today = todayYmd();
  const from = daysAgoYmd(LOW_MARGIN_PRODUCT_LOOKBACK_DAYS - 1);
  const rows = await fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
    momentFrom: momentFrom(from),
    momentTo: momentTo(today),
  }).catch(() => [] as ProfitByProductRow[]);
  return rows
    .filter((r) => r.sellQuantity > 0 && r.margin < LOW_MARGIN_PRODUCT_THRESHOLD)
    .map((r) => ({ name: r.assortment.name, margin: r.margin, qty: r.sellQuantity }))
    .sort((a, b) => a.margin - b.margin);
}

// ---------- CRM debtors (Telegram "👥 CRM" button) ----------

interface IncomingPaymentRow {
  moment: string;
  agent?: MetaRef;
}

/**
 * Last incoming-payment date (bank or cash) per counterparty, within the last
 * `windowDays`. Scoped to a window — not all-time — because paymentin/cashin
 * are expensive to page through on this account (~5s per 1000-row page), and a
 * debtor list only ever needs to know "did they pay within the last N days".
 */
// A plain object, not a Map: `cached()` persists results through Next's Data
// Cache (see lib/cache.ts), which round-trips values through JSON — a Map
// would silently serialize to `{}` and lose every entry.
function getRecentPaymentDates(windowDays: number): Promise<Record<string, string>> {
  return cached(`recent-payment-dates:${windowDays}`, () => getRecentPaymentDatesImpl(windowDays));
}

async function getRecentPaymentDatesImpl(windowDays: number): Promise<Record<string, string>> {
  const filter = buildFilter([`moment>=${momentFrom(daysAgoYmd(windowDays - 1))}`]);
  const [paymentins, cashins] = await Promise.all([
    fetchAllRows<IncomingPaymentRow>("entity/paymentin", { filter, expand: "agent" }, 5000).catch(
      () => [] as IncomingPaymentRow[]
    ),
    fetchAllRows<IncomingPaymentRow>("entity/cashin", { filter, expand: "agent" }, 5000).catch(
      () => [] as IncomingPaymentRow[]
    ),
  ]);
  const dates: Record<string, string> = {};
  for (const p of [...paymentins, ...cashins]) {
    const href = p.agent?.meta.href;
    if (!href) continue;
    const id = idFromHref(href);
    const cur = dates[id];
    if (!cur || p.moment > cur) dates[id] = p.moment;
  }
  return dates;
}

export interface DebtorRow {
  name: string;
  phone: string;
  balance: number;
  lastPaymentDate: string | null;
  lastDemandDate: string | null;
}

/**
 * Customers who owe us money (negative balance = shipped more than paid — see
 * getDebtsData above). Explicitly customer-only: suppliers/employees can also
 * carry a balance, but a "debtor" list here means people who owe US, not the
 * other way around. Further narrowed to pharmacies ("Аптека" status) only —
 * wholesalers ("Оптомшик") and other statuses are excluded from both debtor lists.
 */
async function getDebtorCandidates(): Promise<CounterpartyRow[]> {
  const counterparties = await getCounterparties();
  return counterparties.filter((c) => c.segment === "customer" && c.balance < 0 && isPharmacyDebtor(c));
}

/** Debtors who haven't made a single payment in the last 30 days (or ever, going back 90 days). */
export async function getStaleDebtors30d(): Promise<DebtorRow[]> {
  const cutoffDays = 90;
  const cutoff = daysAgoYmd(29);
  const [candidates, recentPayments] = await Promise.all([getDebtorCandidates(), getRecentPaymentDates(cutoffDays)]);
  return candidates
    .map((c) => ({
      name: c.name,
      phone: c.phone,
      balance: c.balance,
      lastPaymentDate: recentPayments[c.id] ?? null,
      lastDemandDate: c.lastDemandDate,
    }))
    .filter((r) => r.lastPaymentDate === null || dayOf(r.lastPaymentDate) < cutoff)
    .sort((a, b) => a.balance - b.balance); // biggest debt first (most negative)
}

/** Debtors who, on top of owing money, haven't paid *or* bought anything in the last 3 months — gone quiet entirely. */
export async function getDormantDebtors3mo(): Promise<DebtorRow[]> {
  const cutoffDays = 100; // a bit past 3 real calendar months, so the fetch window fully covers `cutoff` below
  const cutoff = lastMonths(3)[0].start;
  const [candidates, recentPayments] = await Promise.all([getDebtorCandidates(), getRecentPaymentDates(cutoffDays)]);
  return candidates
    .map((c) => ({
      name: c.name,
      phone: c.phone,
      balance: c.balance,
      lastPaymentDate: recentPayments[c.id] ?? null,
      lastDemandDate: c.lastDemandDate,
    }))
    .filter((r) => r.lastPaymentDate === null || dayOf(r.lastPaymentDate) < cutoff)
    .filter((r) => r.lastDemandDate === null || dayOf(r.lastDemandDate) < cutoff)
    .sort((a, b) => a.balance - b.balance);
}

// ---------- month vs month sales report ----------

/** "cur" = the running month (to date), "prev" = any closed month (vs the month before it). */
export type MonthReportMode = "cur" | "prev";

/** How many closed months back the monthly report lets you page. */
export const MONTH_REPORT_MAX_BACK = 24;

export interface MonthPeriod {
  label: string; // "YYYY-MM"
  start: string;
  end: string; // inclusive, YYYY-MM-DD
  /** True when this is only part of the month (the running month to date, or its like-for-like baseline). */
  partial: boolean;
}

export interface MonthHeadline {
  /** Step-by-step gross profit: sales, returns, cost, profit, plus items with no or too high a cost. */
  pl: ProfitBreakdown;
  revenue: number;
  cogs: number;
  profit: number;
  margin: number;
  orders: number;
  avgCheck: number;
  payments: number;
  qty: number;
  customers: number;
}

export interface MoverRow {
  name: string;
  cur: number;
  prev: number;
  change: number;
  changePct: number | null;
}

export type CustomerCauseKey =
  | "lostLate"
  | "lostNotDue"
  | "lostRare"
  | "customersLess"
  | "customersMore"
  | "newCustomers"
  | "cycleReturn"
  | "reactivated"
  | "otherSegments";
export type ProductCauseKey = "outOfStock" | "notSoldInStock" | "volume" | "price" | "newProducts";
export type OrdersCauseKey = "customersCount" | "ordersPerCustomer" | "avgCheck";

export interface DropCause {
  key: CustomerCauseKey | ProductCauseKey | OrdersCauseKey;
  amount: number;
  /** Number of customers/products behind this cause (where meaningful). */
  count: number;
  /** The biggest contributors to this cause, by absolute effect. */
  top: { name: string; amount: number }[];
}

export interface DropLens {
  key: "customers" | "products" | "orders";
  total: number; // revenue change this lens explains (cur − prev); the same for all three lenses
  /** Sum of every negative item (customer/product) — what was lost before anything offset it. */
  loss: number;
  /** Sum of every positive item — what was gained on top. */
  gain: number;
  lossCount: number;
  gainCount: number;
  causes: DropCause[];
  /** Orders lens only: the three factors of shipments = customers × orders per customer × average check. */
  factors?: { customers: [number, number]; perCustomer: [number, number]; avgCheck: [number, number] };
}

/** Where a customer who stopped buying stands against their own usual purchase interval. */
export type LostStatus = "late" | "notDue" | "rare" | "back";

export interface LostCustomerRow {
  id: string;
  name: string;
  prevRevenue: number;
  prevOrders: number;
  debt: number; // what they owe us now (positive), 0 if nothing
  /** Median days between their purchases over the last year; null with fewer than two purchase weeks. */
  cycleDays: number | null;
  lastPurchase: string | null;
  daysSince: number | null;
  status: LostStatus;
}

export interface NewCustomerRow {
  id: string;
  name: string;
  firstDate: string | null;
  revenue: number;
  orders: number;
  paid: number;
  debt: number;
}

export interface ReactivatedRow {
  id: string;
  name: string;
  /** Start of the last week they bought in before this period (within a year), null if longer ago. */
  lastBefore: string | null;
  gapDays: number | null;
  revenue: number;
  orders: number;
  debt: number;
}

export interface RegularSkipRow {
  id: string;
  name: string;
  /** In how many of the last REGULAR_MONTHS full months they bought (or paid). */
  months: number;
  avgMonthly: number;
  lastDate: string | null;
  daysSince: number | null;
  cycleDays: number | null;
  debt: number;
}

export interface FullPriceUnpaidRow {
  demandId: string;
  number: string;
  customerId: string;
  customerName: string;
  date: string;
  days: number;
  sum: number;
  paid: number;
  due: number;
  priceType: string;
  debt: number;
}

export interface LostProductRow {
  name: string;
  prevRevenue: number;
  prevQty: number;
  stock: number;
}

export interface UnpaidCustomerRow {
  id: string;
  name: string;
  prevPaid: number;
  debt: number;
  lastDemandDate: string | null;
  /** Latest incoming payment. */
  lastPaymentDate: string | null;
  /** Whole days from that payment to today. */
  daysSincePayment: number | null;
  /** Date of the oldest shipment the current debt still comes from (see debtAgeOf); null = no debt. */
  debtSince: string | null;
  /** Whole days from debtSince to today: how long the debt has really been standing. */
  debtDays: number | null;
  /** The debt is older than the shipment history we read, so debtDays is a minimum. */
  debtOlder: boolean;
  /** Part of the debt from shipments more than DEBT_FRESH_DAYS old. */
  overdue: number;
}

export interface OutOfStockSoldRow {
  name: string;
  prevQty: number;
  prevRevenue: number;
  curQty: number;
  stock: number;
}

export type AbcGroup = "A" | "B" | "C";

export interface AbcRow {
  name: string;
  revenue: number;
  share: number;
  cumulative: number;
  group: AbcGroup;
}

export interface MonthReportData {
  mode: MonthReportMode;
  /** The running month ("YYYY-MM"), so the view knows where paging forward stops. */
  thisMonthLabel: string;
  /** The oldest month the report pages back to. */
  oldestMonthLabel: string;
  current: MonthPeriod;
  baseline: MonthPeriod;
  /** Full-month revenue of the baseline month, for context when the comparison is like-for-like (partial). */
  baselineFullRevenue: number;
  cur: MonthHeadline;
  prev: MonthHeadline;
  /** Cumulative revenue (shipments) by day of month, for the trend chart. */
  daily: { day: number; cur: number | null; prev: number | null }[];
  productGrowers: MoverRow[];
  productFallers: MoverRow[];
  customerGrowers: MoverRow[];
  customerFallers: MoverRow[];
  lenses: DropLens[];
  lostCustomers: LostCustomerRow[];
  lostProducts: LostProductRow[];
  unpaidCustomers: UnpaidCustomerRow[];
  outOfStockSold: OutOfStockSoldRow[];
  abcProducts: AbcRow[];
  abcCustomers: AbcRow[];
  /** Customer lists for the deeper analysis. */
  newCustomers: NewCustomerRow[];
  reactivatedCustomers: ReactivatedRow[];
  regularBuyersSkipped: RegularSkipRow[];
  regularPayersSkipped: RegularSkipRow[];
  fullPriceUnpaid: FullPriceUnpaidRow[];
  /** Thresholds the lists above were built with, so the page can state them. */
  rules: {
    regularMonths: number;
    regularMin: number;
    reactivateMonths: number;
    fullPriceDays: number;
    historyWeeks: number;
  };
}

interface MoneyInRow {
  moment: string;
  sum: number;
  agent?: MetaRef;
}

function addMonths(label: string, delta: number): { label: string; start: string; end: string } {
  const [y, m] = label.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  const ny = d.getUTCFullYear();
  const nm = d.getUTCMonth();
  const l = `${ny}-${String(nm + 1).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return { label: l, start: `${l}-01`, end: `${l}-${String(lastDay).padStart(2, "0")}` };
}

/** Profit-by-product rows for any range; full calendar months reuse the shared month cache. */
function getRangeProfitRows(p: MonthPeriod): Promise<ProfitByProductRow[]> {
  if (!p.partial) return getMonthProfitRows(p);
  return cached(`profit-range:v2:${p.start}:${p.end}`, () =>
    fetchAllRows<ProfitByProductRow>("report/profit/byvariant", {
      momentFrom: momentFrom(p.start),
      momentTo: momentTo(p.end),
    })
      .then(trimProfitRows)
      .catch(() => [] as ProfitByProductRow[])
  );
}

interface ProfitByCounterpartyRow {
  counterparty: { meta: { href: string }; name: string };
  salesCount: number;
  sellSum: number;
}

interface CustomerSales {
  id: string;
  name: string;
  orders: number;
  revenue: number;
}

/**
 * Per-customer sales for a range, from MoySklad's aggregated profit-by-counterparty
 * report (~0.5s) — far cheaper than paging every shipment document (~7s per month).
 */
function getRangeCustomerSales(p: MonthPeriod): Promise<CustomerSales[]> {
  const closed = p.end < todayYmd();
  return cached(
    `customer-sales-range:${p.start}:${p.end}`,
    () =>
      fetchAllRows<ProfitByCounterpartyRow>("report/profit/bycounterparty", {
        momentFrom: momentFrom(p.start),
        momentTo: momentTo(p.end),
      }).then((rows) =>
        rows.map((r) => ({
          id: idFromHref(r.counterparty.meta.href),
          name: r.counterparty.name,
          orders: r.salesCount,
          revenue: r.sellSum,
        }))
      ),
    closed ? CLOSED_MONTH_TTL_SECONDS : undefined
  );
}

/** Shipment sum per day (index 0 = day 1) for a range, from `report/sales/plotseries`. */
function getRangeDailySales(start: string, end: string): Promise<number[]> {
  const closed = end < todayYmd();
  return cached(
    `daily-sales-range:${start}:${end}`,
    async () => {
      const res = await msGet<{ series: { date: string; sum: number }[] }>("report/sales/plotseries", {
        momentFrom: momentFrom(start),
        momentTo: momentTo(end),
        interval: "day",
      });
      const days = new Array<number>(Number(end.slice(8, 10))).fill(0);
      for (const s of res.series ?? []) {
        const d = Number(s.date.slice(8, 10));
        if (d >= 1 && d <= days.length) days[d - 1] += s.sum;
      }
      return days;
    },
    closed ? CLOSED_MONTH_TTL_SECONDS : undefined
  );
}

function getRangeMoneyIn(p: MonthPeriod): Promise<MoneyInRow[]> {
  const closed = p.end < todayYmd();
  const filter = dateRangeFilter(p.start, p.end);
  // Money moved in from one of our own legal entities is a transfer between our accounts, not a
  // customer paying (November 2026: 190M of the 3.05B "Приход" was such transfers).
  const trim = (rows: MoneyInRow[]) =>
    rows
      .filter((r) => !r.agent?.meta.href.includes("/entity/organization/"))
      .map((r) => ({ moment: r.moment, sum: r.sum, agent: r.agent ? { meta: { href: r.agent.meta.href } } : undefined }));
  return cached(
    `money-in-range:v2:${p.start}:${p.end}`,
    async () => {
      const [paymentins, cashins] = await Promise.all([
        fetchAllRows<MoneyInRow>("entity/paymentin", { filter }, 20000).catch(() => [] as MoneyInRow[]),
        fetchAllRows<MoneyInRow>("entity/cashin", { filter }, 20000).catch(() => [] as MoneyInRow[]),
      ]);
      return [...trim(paymentins), ...trim(cashins)];
    },
    closed ? CLOSED_MONTH_TTL_SECONDS : undefined
  );
}

interface ProductAgg {
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
}

function aggregateProducts(rows: ProfitByProductRow[]): Map<string, ProductAgg> {
  const m = new Map<string, ProductAgg>();
  for (const r of rows) {
    const name = r.assortment.name;
    const cur = m.get(name) ?? { qty: 0, revenue: 0, cost: 0, profit: 0 };
    // Net of returns, so the per-product changes add up to the headline revenue change.
    cur.qty += r.sellQuantity - (r.returnQuantity ?? 0);
    cur.revenue += r.sellSum - (r.returnSum ?? 0);
    cur.cost += r.sellCostSum - (r.returnCostSum ?? 0);
    cur.profit += r.profit;
    m.set(name, cur);
  }
  return m;
}

function aggregateCustomers(
  rows: CustomerSales[],
  segmentOf: (id: string) => CounterpartySegment | undefined
): Map<string, { revenue: number; orders: number }> {
  const m = new Map<string, { revenue: number; orders: number }>();
  for (const r of rows) {
    const seg = segmentOf(r.id);
    if (seg === "supplier" || seg === "employee") continue;
    const cur = m.get(r.id) ?? { revenue: 0, orders: 0 };
    cur.revenue += r.revenue;
    cur.orders += r.orders;
    m.set(r.id, cur);
  }
  return m;
}

function headline(profitRows: ProfitByProductRow[], sales: CustomerSales[], moneyIn: MoneyInRow[], customers: number): MonthHeadline {
  const pl = profitBreakdown(profitRows);
  const { revenue, cogs, profit } = pl;
  const qty = profitRows.reduce((s, r) => s + Math.max(r.sellQuantity, 0), 0);
  const shipments = sales.reduce((s, r) => s + r.revenue, 0);
  const orders = sales.reduce((s, r) => s + r.orders, 0);
  return {
    pl,
    revenue,
    cogs,
    profit,
    margin: pl.margin,
    orders,
    avgCheck: orders > 0 ? shipments / orders : 0,
    payments: moneyIn.reduce((s, p) => s + p.sum, 0),
    qty,
    customers,
  };
}

function movers(cur: Map<string, number>, prev: Map<string, number>, nameOf: (k: string) => string, limit: number) {
  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const rows: MoverRow[] = [...keys].map((k) => {
    const c = cur.get(k) ?? 0;
    const p = prev.get(k) ?? 0;
    return { name: nameOf(k), cur: c, prev: p, change: c - p, changePct: p !== 0 ? (c - p) / Math.abs(p) : null };
  });
  return {
    growers: rows.filter((r) => r.change > 0).sort((a, b) => b.change - a.change).slice(0, limit),
    fallers: rows.filter((r) => r.change < 0).sort((a, b) => a.change - b.change).slice(0, limit),
  };
}

/**
 * Classic ABC split by revenue: A = the items that make up the first ~80% of revenue
 * (the one crossing 80% included), B = the next ~15%, C = the remaining ~5%.
 */
function abcAnalysis(entries: [string, number][]): AbcRow[] {
  const positive = entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = positive.reduce((s, [, v]) => s + v, 0);
  let cumulative = 0;
  return positive.map(([name, revenue]) => {
    const before = cumulative;
    const share = total > 0 ? revenue / total : 0;
    cumulative += share;
    const group: AbcGroup = before < 0.8 ? "A" : before < 0.95 ? "B" : "C";
    return { name, revenue, share, cumulative, group };
  });
}

function cumulative(perDay: number[]): number[] {
  let run = 0;
  return perDay.map((v) => (run += v));
}

const MOVERS_LIMIT = 25;
const CAUSE_TOP = 6;

/** Purchase history used for each customer's usual interval. */
const HISTORY_WEEKS = 52;
/** "Buys/pays every month": active in at least REGULAR_MIN of the last REGULAR_MONTHS full months. */
const REGULAR_MONTHS = 6;
const REGULAR_MIN = 5;
/** No purchase in this many full months before the period, then bought again: reactivated. */
const REACTIVATE_MONTHS = 6;
/** A full-price ("100%") shipment still unpaid after this many days is listed. */
const FULL_PRICE_DAYS = 5;
/** Price types meaning "pay now, no instalment" in this MoySklad account. */
const FULL_PRICE_MARK = "100%";
const DAY_MS = 86_400_000;

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / DAY_MS);
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/**
 * Week buckets (Monday–Sunday) covering `weeks` weeks before `beforeYmd`. Monday-aligned so a
 * closed week's cache entry is reused from month to month; only the last one may be cut short.
 */
function historyWeeks(beforeYmd: string, weeks: number): { start: string; end: string }[] {
  const last = addDays(beforeYmd, -1);
  const dow = (new Date(`${last}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday
  const lastMonday = addDays(last, -dow);
  const out = [{ start: lastMonday, end: last }];
  for (let i = 1; i < weeks; i++) {
    const s = addDays(lastMonday, -7 * i);
    out.push({ start: s, end: addDays(s, 6) });
  }
  return out.reverse();
}

interface LightDemand {
  id: string;
  name: string;
  moment: string;
  agentId: string;
  sum: number;
  payedSum: number;
}

/** Shipment headers for one calendar month (no positions); closed months are kept for 30 days. */
function getMonthDemandsLight(m: { label: string; start: string; end: string }): Promise<LightDemand[]> {
  const closed = m.end < todayYmd();
  return cached(
    `demands-light:${m.label}`,
    async () => {
      const rows = await fetchAllRows<DemandRow & { payedSum?: number }>(
        "entity/demand",
        { filter: dateRangeFilter(m.start, m.end) },
        20000
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        moment: r.moment,
        agentId: r.agent ? idFromHref(r.agent.meta.href) : "",
        sum: r.sum,
        payedSum: r.payedSum ?? 0,
      }));
    },
    closed ? CLOSED_MONTH_TTL_SECONDS : undefined
  );
}

/** Debt from shipments up to this many days old is a normal running balance, not overdue. */
export const DEBT_FRESH_DAYS = 30;
/** Months of shipments read to date a debt. */
const DEBT_HISTORY_MONTHS = 12;

export interface DebtAge {
  since: string;
  days: number;
  older: boolean;
  overdue: number;
}

/**
 * Dates a customer's balance: payments settle the oldest shipments first, so what is still owed
 * comes from the newest ones. Walks back from the latest shipment (`shipments` newest first)
 * until the debt is covered. The time since the last payment says nothing about this: someone
 * who paid 30 days ago and took goods yesterday owes for yesterday.
 *
 * A leftover of under 1% of the debt (at most 100 000 so'm) on an old shipment does not make
 * the whole debt old.
 */
function debtAgeOf(debt: number, shipments: LightDemand[], today: string, historyStart: string): DebtAge | null {
  if (debt <= 0) return null;
  const dust = Math.min(debt * 0.01, 100_000 * 100);
  let left = debt;
  let since: string | null = null;
  let overdue = 0;
  for (const d of shipments) {
    if (left <= 0 || (since !== null && left <= dust)) break;
    const date = dayOf(d.moment);
    const part = Math.min(left, d.sum);
    if (part <= 0) continue;
    if (daysBetween(date, today) > DEBT_FRESH_DAYS) overdue += part;
    since = date;
    left -= part;
  }
  const older = since === null || left > dust;
  if (older) {
    overdue += left;
    since = historyStart;
  }
  return { since: since!, days: Math.max(0, daysBetween(since!, today)), older, overdue };
}

interface AssortmentPriceRow {
  id: string;
  salePrices?: { value: number; priceType: { name: string } }[];
  product?: { meta: { href: string } };
}

/** Current sale prices by assortment id (variants without their own prices fall back to the product's). */
function getSalePrices(): Promise<Record<string, Record<string, number>>> {
  return cached(
    "sale-prices",
    async () => {
      const rows = await fetchAllRows<AssortmentPriceRow>("entity/assortment", {}, 20000);
      const own: Record<string, Record<string, number>> = {};
      const parent: Record<string, string> = {};
      for (const r of rows) {
        own[r.id] = Object.fromEntries((r.salePrices ?? []).filter((s) => s.value > 0).map((s) => [s.priceType.name, s.value]));
        if (r.product) parent[r.id] = idFromHref(r.product.meta.href);
      }
      for (const [id, p] of Object.entries(parent)) {
        if (Object.keys(own[id] ?? {}).length === 0 && own[p]) own[id] = own[p];
      }
      return own;
    },
    60 * 60
  );
}

interface DemandWithPositions {
  id: string;
  name: string;
  moment: string;
  sum: number;
  payedSum: number;
  agent?: MetaRef;
  positions: { rows?: { quantity: number; price: number; discount?: number; assortment: { meta: { href: string } } }[] };
}

/**
 * Shipments sold at a "100%" (pay-now) price that are still not fully paid after FULL_PRICE_DAYS.
 * Candidates come from the cached shipment lists of this and last month; their payment state
 * and positions are then re-read fresh, 80 at a time, so a payment made since is never missed.
 */
function getFullPriceUnpaid(): Promise<Omit<FullPriceUnpaidRow, "customerName" | "debt">[]> {
  const today = todayYmd();
  return cached(`fullprice-unpaid:${today}`, async () => {
    const [m1, m2] = lastMonths(2);
    const [a, b, prices] = await Promise.all([getMonthDemandsLight(m1), getMonthDemandsLight(m2), getSalePrices()]);
    const cutoff = addDays(today, -FULL_PRICE_DAYS);
    const candidates = [...a, ...b].filter((d) => d.payedSum < d.sum - 100 && dayOf(d.moment) <= cutoff);
    const out: Omit<FullPriceUnpaidRow, "customerName" | "debt">[] = [];
    for (let i = 0; i < candidates.length; i += 80) {
      const ids = candidates.slice(i, i + 80).map((d) => `id=${d.id}`);
      const res = await msGet<MsListResponse<DemandWithPositions>>("entity/demand", {
        filter: ids.join(";"),
        expand: "positions",
        limit: 100,
      }).catch(() => null);
      for (const d of res?.rows ?? []) {
        if (d.payedSum >= d.sum - 100) continue;
        const byType = new Map<string, number>();
        let total = 0;
        for (const p of d.positions.rows ?? []) {
          const line = p.price * p.quantity * (1 - (p.discount ?? 0) / 100);
          total += line;
          const sp = prices[idFromHref(p.assortment.meta.href)] ?? {};
          const match = Object.entries(sp).find(([, v]) => Math.abs(v - p.price) <= 100);
          const key = match ? match[0] : "";
          byType.set(key, (byType.get(key) ?? 0) + line);
        }
        let fullSum = 0;
        let dominant = "";
        let dominantSum = 0;
        for (const [k, v] of byType) {
          if (k.includes(FULL_PRICE_MARK)) {
            fullSum += v;
            if (v > dominantSum) [dominant, dominantSum] = [k, v];
          }
        }
        if (total <= 0 || fullSum / total < 0.5) continue;
        const date = dayOf(d.moment);
        out.push({
          demandId: d.id,
          number: d.name,
          customerId: d.agent ? idFromHref(d.agent.meta.href) : "",
          date,
          days: daysBetween(date, today),
          sum: d.sum,
          paid: d.payedSum,
          due: d.sum - d.payedSum,
          priceType: dominant,
        });
      }
    }
    return out.sort((x, y) => y.days - x.days || y.due - x.due);
  });
}

/**
 * Resolves the `?m=` query value to a month label: "prev" = last month, "YYYY-MM" within
 * MONTH_REPORT_MAX_BACK closed months, anything else (or the future) = the running month.
 */
export function resolveReportMonth(m: string | undefined): string {
  const thisLabel = lastMonths(1)[0].label;
  if (m === "prev") return addMonths(thisLabel, -1).label;
  if (!m || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || m >= thisLabel) return thisLabel;
  const oldest = addMonths(thisLabel, -MONTH_REPORT_MAX_BACK).label;
  return m < oldest ? oldest : m;
}

/** The report for `month` ("YYYY-MM"); the running month by default. */
export function getMonthReport(month?: string): Promise<MonthReportData> {
  const label = resolveReportMonth(month);
  return cached(`month-report:v7:${label}:${todayYmd()}`, () => getMonthReportImpl(label));
}

async function getMonthReportImpl(label: string): Promise<MonthReportData> {
  const today = todayYmd();
  const thisMonth = lastMonths(1)[0];
  const mode: MonthReportMode = label === thisMonth.label ? "cur" : "prev";

  // "Bu oy": the running month to date vs the same days of last month (like-for-like),
  // so a half-finished month isn't compared against a whole one.
  // "O'tgan oy": last full month vs the full month before it.
  let current: MonthPeriod;
  let baseline: MonthPeriod;
  let baselineFull: { label: string; start: string; end: string };
  if (mode === "cur") {
    const prevM = addMonths(thisMonth.label, -1);
    const dayN = Number(today.slice(8, 10));
    const prevLast = Number(prevM.end.slice(8, 10));
    const isLastDay = today === thisMonth.end;
    const baseEndDay = isLastDay ? prevLast : Math.min(dayN, prevLast);
    current = { label: thisMonth.label, start: thisMonth.start, end: today, partial: !isLastDay };
    baseline = {
      label: prevM.label,
      start: prevM.start,
      end: `${prevM.label}-${String(baseEndDay).padStart(2, "0")}`,
      partial: baseEndDay < prevLast,
    };
    baselineFull = prevM;
  } else {
    const target = addMonths(label, 0);
    const before = addMonths(label, -1);
    current = { ...target, partial: false };
    baseline = { ...before, partial: false };
    baselineFull = before;
  }

  // The REGULAR_MONTHS full months before the period, newest first, and weekly history before it.
  const priorMonths: MonthPeriod[] = Array.from({ length: Math.max(REGULAR_MONTHS, REACTIVATE_MONTHS) }, (_, i) => ({
    ...addMonths(current.label, -(i + 1)),
    partial: false,
  }));
  const weeks = historyWeeks(current.start, HISTORY_WEEKS);

  const [curProfit, prevProfit, curSales, prevSales, curDaily, baseDaily, curMoney, prevMoney, counterparties, stock] =
    await Promise.all([
      getRangeProfitRows(current),
      getRangeProfitRows(baseline),
      getRangeCustomerSales(current),
      getRangeCustomerSales(baseline),
      getRangeDailySales(current.start, current.end),
      getRangeDailySales(baselineFull.start, baselineFull.end),
      getRangeMoneyIn(current),
      getRangeMoneyIn(baseline),
      getCounterparties(),
      getFullStockSnapshot(),
    ]);
  // Queued behind the above (MoySklad serialises every call anyway); all closed ranges are cached for 30 days.
  const priorSales = await Promise.all(priorMonths.map((p) => getRangeCustomerSales(p)));
  const weekSales = await Promise.all(weeks.map((w) => getRangeCustomerSales({ label: "", ...w, partial: true })));
  const priorMoney = await Promise.all(priorMonths.slice(0, REGULAR_MONTHS).map((p) => getRangeMoneyIn(p)));
  const fullPriceRaw = await getFullPriceUnpaid().catch(() => []);
  const debtMonths = lastMonths(DEBT_HISTORY_MONTHS);
  const debtShipments = (await Promise.all(debtMonths.map((p) => getMonthDemandsLight(p)))).flat();
  // For a past month, customers may have paid since: look up their real last payment.
  const recentPaid: Record<string, string> = mode === "prev" ? await getRecentPaymentDates(90).catch(() => ({})) : {};

  const balanceById = new Map(counterparties.map((c) => [c.id, c]));
  const salesNames = new Map([...prevSales, ...curSales].map((r) => [r.id, r.name]));
  const nameOfCustomer = (id: string) => balanceById.get(id)?.name ?? salesNames.get(id) ?? id;
  const segmentOf = (id: string) => balanceById.get(id)?.segment;
  const debtOf = (id: string) => {
    const b = balanceById.get(id)?.balance ?? 0;
    return b < -100 ? -b : 0; // ignore sub-1-so'm rounding leftovers
  };
  const stockByName = new Map<string, number>();
  for (const s of stock) stockByName.set(s.name, (stockByName.get(s.name) ?? 0) + s.stock);

  const curProducts = aggregateProducts(curProfit);
  const prevProducts = aggregateProducts(prevProfit);
  const curCustomers = aggregateCustomers(curSales, segmentOf);
  const prevCustomers = aggregateCustomers(prevSales, segmentOf);

  const cur = headline(curProfit, curSales, curMoney, curCustomers.size);
  const prev = headline(prevProfit, prevSales, prevMoney, prevCustomers.size);

  // ----- movers -----
  const revMap = (m: Map<string, { revenue: number }>) => new Map([...m.entries()].map(([k, v]) => [k, v.revenue]));
  const productMovers = movers(revMap(curProducts), revMap(prevProducts), (k) => k, MOVERS_LIMIT);
  const customerMovers = movers(revMap(curCustomers), revMap(prevCustomers), nameOfCustomer, MOVERS_LIMIT);

  // ----- per-customer history: usual purchase interval, prior months active -----
  const weekActive = new Map<string, string[]>();
  weekSales.forEach((rows, i) => {
    for (const r of rows) {
      if (r.revenue <= 0) continue;
      const list = weekActive.get(r.id) ?? [];
      list.push(weeks[i].start);
      weekActive.set(r.id, list);
    }
  });
  const cycleOf = (id: string): number | null => {
    const ws = weekActive.get(id) ?? [];
    if (ws.length < 2) return null;
    const gaps: number[] = [];
    for (let i = 1; i < ws.length; i++) gaps.push(daysBetween(ws[i - 1], ws[i]));
    return median(gaps);
  };
  const lastWeekOf = (id: string): string | null => {
    const ws = weekActive.get(id);
    return ws && ws.length ? ws[ws.length - 1] : null;
  };
  const priorRevenue = priorSales.map((rows) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.revenue > 0) m.set(r.id, (m.get(r.id) ?? 0) + r.revenue);
    return m;
  });
  const boughtInPrior = (id: string, months: number) => priorRevenue.slice(0, months).some((m) => m.has(id));
  const lastDemandOf = (id: string): string | null => {
    const d = balanceById.get(id)?.lastDemandDate;
    return d ? dayOf(d) : null;
  };
  /** Days of slack after the usual interval before a customer counts as late. */
  const graceOf = (cycle: number) => Math.max(7, Math.round(cycle * 0.25));
  const lostStatusOf = (id: string): { status: LostStatus; cycleDays: number | null; lastPurchase: string | null; daysSince: number | null } => {
    const cycleDays = cycleOf(id);
    const lastPurchase = lastDemandOf(id);
    const daysSince = lastPurchase ? daysBetween(lastPurchase, today) : null;
    let status: LostStatus;
    if (lastPurchase && lastPurchase > current.end) status = "back";
    else if (cycleDays === null || daysSince === null) status = "rare";
    else status = daysSince <= cycleDays + graceOf(cycleDays) ? "notDue" : "late";
    return { status, cycleDays, lastPurchase, daysSince };
  };

  // ----- why it changed: three independent views, each summing to the same total change -----
  type Bucket = { amount: number; count: number; items: { name: string; amount: number }[] };
  const newBuckets = <K extends string>(keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, { amount: 0, count: 0, items: [] } as Bucket])) as Record<K, Bucket>;
  const addTo = (b: Bucket, name: string, amount: number, count = 1) => {
    b.amount += amount;
    b.count += count;
    if (amount !== 0) b.items.push({ name, amount });
  };
  const toCauses = <K extends DropCause["key"]>(buckets: Record<K, Bucket>): DropCause[] =>
    (Object.keys(buckets) as K[]).map((key) => ({
      key,
      amount: buckets[key].amount,
      count: buckets[key].count,
      top: buckets[key].items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, CAUSE_TOP),
    }));
  const gross = (deltas: number[]) => ({
    loss: deltas.filter((d) => d < 0).reduce((s, d) => s + d, 0),
    gain: deltas.filter((d) => d > 0).reduce((s, d) => s + d, 0),
    lossCount: deltas.filter((d) => d < 0).length,
    gainCount: deltas.filter((d) => d > 0).length,
  });

  // Every counterparty, suppliers and staff included, so this lens totals the same as the other two.
  const sumById = (rows: CustomerSales[]) => {
    const m = new Map<string, { revenue: number; orders: number }>();
    for (const r of rows) {
      const v = m.get(r.id) ?? { revenue: 0, orders: 0 };
      v.revenue += r.revenue;
      v.orders += r.orders;
      m.set(r.id, v);
    }
    return m;
  };
  const allCur = sumById(curSales);
  const allPrev = sumById(prevSales);

  const customerLens: DropLens = (() => {
    const c = newBuckets([
      "lostLate",
      "lostNotDue",
      "lostRare",
      "customersLess",
      "customersMore",
      "newCustomers",
      "cycleReturn",
      "reactivated",
      "otherSegments",
    ] as const);
    const deltas: number[] = [];
    for (const id of new Set([...allCur.keys(), ...allPrev.keys()])) {
      const a = allCur.get(id)?.revenue ?? 0;
      const b = allPrev.get(id)?.revenue ?? 0;
      const delta = a - b;
      if (delta === 0) continue;
      deltas.push(delta);
      const name = nameOfCustomer(id);
      const seg = segmentOf(id);
      if (seg === "supplier" || seg === "employee") {
        addTo(c.otherSegments, name, delta);
        continue;
      }
      if (b > 0 && a <= 0) {
        const s = lostStatusOf(id).status;
        addTo(s === "late" ? c.lostLate : s === "notDue" || s === "back" ? c.lostNotDue : c.lostRare, name, delta);
      } else if (b <= 0 && a > 0) {
        const first = balanceById.get(id)?.firstDemandDate;
        if (first != null && dayOf(first) >= current.start) addTo(c.newCustomers, name, delta);
        else if (boughtInPrior(id, REACTIVATE_MONTHS)) addTo(c.cycleReturn, name, delta);
        else addTo(c.reactivated, name, delta);
      } else {
        addTo(delta < 0 ? c.customersLess : c.customersMore, name, delta);
      }
    }
    const total = [...allCur.values()].reduce((s, v) => s + v.revenue, 0) - [...allPrev.values()].reduce((s, v) => s + v.revenue, 0);
    return { key: "customers", total, ...gross(deltas), causes: toCauses(c) };
  })();

  const productLens: DropLens = (() => {
    const c = newBuckets(["outOfStock", "notSoldInStock", "volume", "price", "newProducts"] as const);
    const deltas: number[] = [];
    for (const name of new Set([...curProducts.keys(), ...prevProducts.keys()])) {
      const a = curProducts.get(name) ?? { qty: 0, revenue: 0, cost: 0, profit: 0 };
      const b = prevProducts.get(name) ?? { qty: 0, revenue: 0, cost: 0, profit: 0 };
      const delta = a.revenue - b.revenue;
      if (delta === 0) continue;
      deltas.push(delta);
      const stockNow = stockByName.get(name) ?? 0;
      if (b.revenue <= 0 && b.qty <= 0) {
        addTo(c.newProducts, name, delta);
      } else if (delta < 0 && stockNow <= 0) {
        addTo(c.outOfStock, name, delta);
      } else if (a.qty <= 0) {
        addTo(c.notSoldInStock, name, delta);
      } else if (b.qty > 0) {
        const pa = a.revenue / a.qty;
        const pb = b.revenue / b.qty;
        const priceEffect = (pa - pb) * a.qty;
        if (Math.abs(pa - pb) > 0.5) addTo(c.price, name, priceEffect);
        if (a.qty !== b.qty) addTo(c.volume, name, delta - priceEffect);
        else c.volume.amount += delta - priceEffect;
      } else {
        addTo(c.volume, name, delta);
      }
    }
    return { key: "products", total: cur.revenue - prev.revenue, ...gross(deltas), causes: toCauses(c) };
  })();

  // Shipments = customers × orders per customer × average check, changed one factor at a time.
  const ordersLens: DropLens = (() => {
    const factor = (rows: CustomerSales[]) => {
      const buyers = new Set(rows.filter((r) => r.orders > 0).map((r) => r.id)).size;
      const orders = rows.reduce((s, r) => s + r.orders, 0);
      const ship = rows.reduce((s, r) => s + r.revenue, 0);
      return { c: buyers, f: buyers > 0 ? orders / buyers : 0, a: orders > 0 ? ship / orders : 0, ship };
    };
    const x1 = factor(curSales);
    const x0 = factor(prevSales);
    const custEffect = (x1.c - x0.c) * x0.f * x0.a;
    const freqEffect = x1.c * (x1.f - x0.f) * x0.a;
    const checkEffect = x1.ship - x0.ship - custEffect - freqEffect;
    const causes: DropCause[] = [
      { key: "customersCount", amount: custEffect, count: x1.c - x0.c, top: [] },
      { key: "ordersPerCustomer", amount: freqEffect, count: 0, top: [] },
      { key: "avgCheck", amount: checkEffect, count: 0, top: [] },
    ];
    return {
      key: "orders",
      total: x1.ship - x0.ship,
      ...gross(causes.map((k) => k.amount)),
      lossCount: 0,
      gainCount: 0,
      causes,
      factors: { customers: [x0.c, x1.c], perCustomer: [x0.f, x1.f], avgCheck: [x0.a, x1.a] },
    };
  })();

  // ----- what happened last month but not this month -----
  const lostCustomers: LostCustomerRow[] = [...prevCustomers.entries()]
    .filter(([id, v]) => v.revenue > 0 && !curCustomers.has(id))
    .map(([id, v]) => ({
      id,
      name: nameOfCustomer(id),
      prevRevenue: v.revenue,
      prevOrders: v.orders,
      debt: debtOf(id),
      ...lostStatusOf(id),
    }))
    .sort((a, b) => b.prevRevenue - a.prevRevenue);

  const lostProducts: LostProductRow[] = [...prevProducts.entries()]
    .filter(([name, v]) => v.qty > 0 && (curProducts.get(name)?.qty ?? 0) <= 0)
    .map(([name, v]) => ({ name, prevRevenue: v.revenue, prevQty: v.qty, stock: stockByName.get(name) ?? 0 }))
    .sort((a, b) => b.prevRevenue - a.prevRevenue);

  // ----- paid last month, not this month -----
  const paidBy = (rows: MoneyInRow[]) => {
    const m = new Map<string, { sum: number; last: string }>();
    for (const p of rows) {
      const href = p.agent?.meta.href;
      if (!href) continue;
      const id = idFromHref(href);
      const seg = segmentOf(id);
      if (seg === "supplier" || seg === "employee") continue;
      const v = m.get(id) ?? { sum: 0, last: "" };
      v.sum += p.sum;
      if (p.moment > v.last) v.last = p.moment;
      m.set(id, v);
    }
    return m;
  };
  const curPaid = paidBy(curMoney);
  // The whole previous month, not the like-for-like days: a payment on the 28th is still a payment.
  const prevPaid = paidBy(priorMoney[0]);

  const shipmentsOf = new Map<string, LightDemand[]>();
  for (const d of [...debtShipments].sort((x, y) => (x.moment < y.moment ? 1 : -1))) {
    const list = shipmentsOf.get(d.agentId);
    if (list) list.push(d);
    else shipmentsOf.set(d.agentId, [d]);
  }
  const debtHistoryStart = debtMonths.map((p) => p.start).sort()[0];

  const unpaidCustomers: UnpaidCustomerRow[] = [...prevPaid.entries()]
    .filter(([id, v]) => v.sum > 0 && !curPaid.has(id))
    .map(([id, v]) => {
      const recent = recentPaid[id] ?? "";
      const lastPaymentDate = recent > v.last ? recent : v.last;
      const debt = debtOf(id);
      const age = debtAgeOf(debt, shipmentsOf.get(id) ?? [], today, debtHistoryStart);
      return {
        id,
        name: nameOfCustomer(id),
        prevPaid: v.sum,
        debt,
        lastDemandDate: balanceById.get(id)?.lastDemandDate ?? null,
        lastPaymentDate,
        daysSincePayment: Math.max(0, daysBetween(dayOf(lastPaymentDate), today)),
        debtSince: age?.since ?? null,
        debtDays: age?.days ?? null,
        debtOlder: age?.older ?? false,
        overdue: age?.overdue ?? 0,
      };
    })
    .sort((a, b) => b.overdue - a.overdue || b.debt - a.debt || b.prevPaid - a.prevPaid);

  // ----- sold in the baseline month, out of stock now -----
  const outOfStockSold: OutOfStockSoldRow[] = [...prevProducts.entries()]
    .filter(([name, v]) => v.qty > 0 && stockByName.has(name) && (stockByName.get(name) ?? 0) <= 0)
    .map(([name, v]) => ({
      name,
      prevQty: v.qty,
      prevRevenue: v.revenue,
      curQty: curProducts.get(name)?.qty ?? 0,
      stock: stockByName.get(name) ?? 0,
    }))
    .sort((a, b) => b.prevRevenue - a.prevRevenue);

  // ----- customer lists -----
  const isCustomer = (id: string) => {
    const seg = segmentOf(id);
    return seg !== "supplier" && seg !== "employee";
  };
  const sinceDays = (ymd: string | null) => (ymd ? Math.max(0, daysBetween(ymd, today)) : null);

  // Very first purchase ever falls inside this period.
  const newCustomers: NewCustomerRow[] = [...curCustomers.entries()]
    .filter(([id, v]) => {
      const first = balanceById.get(id)?.firstDemandDate;
      return v.revenue > 0 && first != null && dayOf(first) >= current.start;
    })
    .map(([id, v]) => ({
      id,
      name: nameOfCustomer(id),
      firstDate: dayOf(balanceById.get(id)!.firstDemandDate!),
      revenue: v.revenue,
      orders: v.orders,
      paid: curPaid.get(id)?.sum ?? 0,
      debt: debtOf(id),
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Bought before, nothing in the REACTIVATE_MONTHS full months before this period, bought again now.
  const reactivatedCustomers: ReactivatedRow[] = [...curCustomers.entries()]
    .filter(([id, v]) => {
      const first = balanceById.get(id)?.firstDemandDate;
      return v.revenue > 0 && first != null && dayOf(first) < current.start && !boughtInPrior(id, REACTIVATE_MONTHS);
    })
    .map(([id, v]) => {
      const lastBefore = lastWeekOf(id);
      return {
        id,
        name: nameOfCustomer(id),
        lastBefore,
        gapDays: lastBefore ? daysBetween(lastBefore, current.start) : null,
        revenue: v.revenue,
        orders: v.orders,
        debt: debtOf(id),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // Bought in at least REGULAR_MIN of the last REGULAR_MONTHS full months, nothing in this period.
  const regularBuyersSkipped: RegularSkipRow[] = (() => {
    const months = priorRevenue.slice(0, REGULAR_MONTHS);
    const ids = new Set(months.flatMap((m) => [...m.keys()]));
    return [...ids]
      .filter((id) => isCustomer(id) && !curCustomers.has(id))
      .map((id) => {
        const active = months.filter((m) => m.has(id)).length;
        const total = months.reduce((s, m) => s + (m.get(id) ?? 0), 0);
        const lastDate = lastDemandOf(id);
        return {
          id,
          name: nameOfCustomer(id),
          months: active,
          avgMonthly: total / REGULAR_MONTHS,
          lastDate,
          daysSince: sinceDays(lastDate),
          cycleDays: cycleOf(id),
          debt: debtOf(id),
        };
      })
      .filter((r) => r.months >= REGULAR_MIN && !(r.lastDate && r.lastDate > current.end))
      .sort((a, b) => b.months - a.months || b.avgMonthly - a.avgMonthly);
  })();

  // Paid in at least REGULAR_MIN of the last REGULAR_MONTHS full months, no payment in this period.
  const regularPayersSkipped: RegularSkipRow[] = (() => {
    const lastPay = new Map<string, string>();
    const months = priorMoney.map((rows) => {
      const m = new Map<string, number>();
      for (const p of rows) {
        const href = p.agent?.meta.href;
        if (!href || p.sum <= 0) continue;
        const id = idFromHref(href);
        m.set(id, (m.get(id) ?? 0) + p.sum);
        if (p.moment > (lastPay.get(id) ?? "")) lastPay.set(id, p.moment);
      }
      return m;
    });
    const ids = new Set(months.flatMap((m) => [...m.keys()]));
    return [...ids]
      .filter((id) => isCustomer(id) && !curPaid.has(id))
      .map((id) => {
        const active = months.filter((m) => m.has(id)).length;
        const total = months.reduce((s, m) => s + (m.get(id) ?? 0), 0);
        const lastDate = lastPay.has(id) ? dayOf(lastPay.get(id)!) : null;
        return {
          id,
          name: nameOfCustomer(id),
          months: active,
          avgMonthly: total / REGULAR_MONTHS,
          lastDate,
          daysSince: sinceDays(lastDate),
          cycleDays: null,
          debt: debtOf(id),
        };
      })
      .filter((r) => r.months >= REGULAR_MIN)
      .sort((a, b) => b.debt - a.debt || b.avgMonthly - a.avgMonthly);
  })();

  const fullPriceUnpaid: FullPriceUnpaidRow[] = fullPriceRaw
    .filter((r) => isCustomer(r.customerId))
    .map((r) => ({ ...r, customerName: nameOfCustomer(r.customerId), debt: debtOf(r.customerId) }));

  // ----- daily cumulative trend -----
  const curCum = cumulative(curDaily);
  const prevCum = cumulative(baseDaily);
  const todayDay = mode === "cur" ? Number(today.slice(8, 10)) : Infinity;
  const maxDays = Math.max(curCum.length, prevCum.length);
  const daily = Array.from({ length: maxDays }, (_, i) => ({
    day: i + 1,
    cur: i < curCum.length && i + 1 <= todayDay ? curCum[i] : null,
    prev: i < prevCum.length ? prevCum[i] : null,
  }));

  return {
    mode,
    thisMonthLabel: thisMonth.label,
    oldestMonthLabel: addMonths(thisMonth.label, -MONTH_REPORT_MAX_BACK).label,
    current,
    baseline,
    baselineFullRevenue: prevCum[prevCum.length - 1] ?? 0,
    cur,
    prev,
    daily,
    productGrowers: productMovers.growers,
    productFallers: productMovers.fallers,
    customerGrowers: customerMovers.growers,
    customerFallers: customerMovers.fallers,
    lenses: [customerLens, productLens, ordersLens],
    lostCustomers,
    lostProducts,
    unpaidCustomers,
    outOfStockSold,
    abcProducts: abcAnalysis([...curProducts.entries()].map(([k, v]) => [k, v.revenue])),
    abcCustomers: abcAnalysis([...curCustomers.entries()].map(([k, v]) => [nameOfCustomer(k), v.revenue])),
    newCustomers,
    reactivatedCustomers,
    regularBuyersSkipped,
    regularPayersSkipped,
    fullPriceUnpaid,
    rules: {
      regularMonths: REGULAR_MONTHS,
      regularMin: REGULAR_MIN,
      reactivateMonths: REACTIVATE_MONTHS,
      fullPriceDays: FULL_PRICE_DAYS,
      historyWeeks: HISTORY_WEEKS,
    },
  };
}
