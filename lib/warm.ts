import "server-only";
import {
  getAnalyticsData,
  getExpensesData,
  getCounterparties,
  getWarehouseData,
  getSuppliers,
  getCompanyHealth,
  getDebtsData,
  getNetProfitData,
  getCustomerAbc,
  getMonthReport,
} from "@/lib/reports";
import { getYearlyReport, yearParam } from "@/lib/yearlyReport";
import { todayYmd, monthStartYmd, monthEndYmd } from "@/lib/tashkent";

/** Loads every section's default view into the cache, one section at a time, in menu order. */
export async function warmSections() {
  const today = todayYmd();
  const from = monthStartYmd();
  const to = monthEndYmd();
  const steps: (() => Promise<unknown>)[] = [
    () => getAnalyticsData(from, to),
    () => getMonthReport(),
    () => getWarehouseData(),
    () => getExpensesData(from, to),
    () => getCounterparties(),
    () => getCustomerAbc(from, to),
    () => getSuppliers(),
    () => getCompanyHealth(today, from),
    () => getDebtsData(),
    () => getNetProfitData(from, to),
    () => getYearlyReport(yearParam(undefined)),
  ];
  for (const step of steps) await step().catch(() => {});
}
