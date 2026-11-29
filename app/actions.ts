"use server";

import { revalidatePath } from "next/cache";
import { bumpCacheEpoch } from "@/lib/cache";
import {
  searchProducts,
  getProductForecast,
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
  getDashboardMonthPL,
  DASHBOARD_TREND_MONTHS,
} from "@/lib/reports";
import { todayYmd, monthStartYmd, monthEndYmd } from "@/lib/tashkent";
import { requireUser } from "@/lib/session";

export async function refreshAllData() {
  await requireUser();
  bumpCacheEpoch();
  revalidatePath("/", "layout");
}

/**
 * Pre-populates the cache for every other section right after the dashboard
 * loads, so navigating to them is instant. Requests still go out one at a
 * time (see lib/moysklad.ts's queue), so this just uses idle time productively
 * instead of racing the user's own navigation.
 */
export async function warmAllData() {
  await requireUser();
  const today = todayYmd();
  const from = monthStartYmd();
  const to = monthEndYmd();
  await Promise.allSettled([
    getAnalyticsData(from, to),
    getExpensesData(from, to),
    getCounterparties(),
    getWarehouseData(),
    getSuppliers(),
    getCompanyHealth(today, from),
    getDebtsData(),
    getNetProfitData(from, to),
    getCustomerAbc(from, to),
    getMonthReport("cur"),
  ]);
}

export async function getDashboardMonthPLAction(index: number) {
  await requireUser();
  index = Math.trunc(Number(index));
  if (!(index >= 0 && index < DASHBOARD_TREND_MONTHS)) throw new Error("invalid month");
  return getDashboardMonthPL(index);
}

export async function searchProductsAction(query: string) {
  await requireUser();
  query = String(query ?? "").slice(0, 100);
  return searchProducts(query);
}

export async function getProductForecastAction(
  productId: string,
  historyMonths: number,
  forecastMonths: number
) {
  await requireUser();
  if (typeof productId !== "string" || !/^[0-9a-f-]{36}$/i.test(productId)) throw new Error("invalid product");
  historyMonths = Math.min(Math.max(Math.trunc(Number(historyMonths)) || 1, 1), 36);
  forecastMonths = Math.min(Math.max(Math.trunc(Number(forecastMonths)) || 1, 1), 24);
  return getProductForecast(productId, historyMonths, forecastMonths);
}
