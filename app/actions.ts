"use server";

import { revalidatePath } from "next/cache";
import { bumpCacheEpoch } from "@/lib/cache";
import {
  searchProducts,
  getProductForecast,
  getDashboardMonthPL,
  DASHBOARD_TREND_MONTHS,
} from "@/lib/reports";
import { warmSections } from "@/lib/warm";
import { requireUser } from "@/lib/session";

export async function refreshAllData() {
  await requireUser();
  bumpCacheEpoch();
  revalidatePath("/", "layout");
}

/**
 * Pre-populates the cache for every other section right after the dashboard
 * loads (and after "Yangilash"), so switching sections is instant until the
 * next refresh. Sections load one after another, in menu order: MoySklad
 * requests are serialized anyway, so this way each section becomes ready as
 * early as possible instead of all of them finishing together at the end.
 */
export async function warmAllData() {
  await requireUser();
  await warmSections();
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
