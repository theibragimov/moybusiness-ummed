import { NextRequest, NextResponse, after } from "next/server";
import {
  getRestockAlerts,
  getLowMarginSalesAlerts,
  getUrgentOutOfStockAlerts,
  getOutOfStockRecentSellers,
  getYesterdaySoldNowOutOfStock,
  getMonthlyComparisonReport,
  getPurchasePriceRises,
  getCompanyHealth,
  getDebtsData,
  getNetProfitData,
} from "@/lib/reports";
import { todayYmd, monthStartYmd, monthEndYmd } from "@/lib/tashkent";
import { sendTelegramMessage, TELEGRAM_PAUSED } from "@/lib/telegram";
import {
  formatLowMarginMessage,
  buildRestockPage,
  buildOosPage,
  buildYesterdaySoldOosPage,
  formatMonthlyComparisonMessage,
  buildPriceRisePage,
} from "@/lib/alertMessages";
import { isLastDayOfMonthTashkent } from "@/lib/tashkent";
import { safeEqual, pingSupabase } from "@/lib/auth";
import { expireCacheFromRoute } from "@/lib/cache";
import { warmSections } from "@/lib/warm";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// How far back to look for new sales on each "margin" run. Must be >= the cron
// interval that hits ?type=margin, or a sale near a run boundary could be missed.
// Vercel's Hobby plan only allows daily crons, so this covers a full day + buffer.
const MARGIN_LOOKBACK_HOURS = 25;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  // Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` automatically. For a manual
  // test, send the same header (or x-cron-secret). Secrets are never accepted in the URL:
  // URLs end up in logs and browser history.
  const auth = req.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : req.headers.get("x-cron-secret") ?? "";
  return safeEqual(given, secret);
}

// Folded into one "stock" job (rather than its own cron) because Vercel's Hobby
// plan caps a project at 2 cron jobs — this one and the margin check below. The
// message shows the full current list (not just what's new) so its "Keyingisi ➡️"
// pagination stays consistent with the on-demand bot buttons.
async function runStockCheck(): Promise<{
  restock: number;
  outOfStock: number;
  outOfStockYesterday: number;
  priceRises: number;
}> {
  const [restock, urgentOutOfStock, yesterdaySoldOutOfStock, priceRises] = await Promise.all([
    getRestockAlerts(),
    getUrgentOutOfStockAlerts(),
    getYesterdaySoldNowOutOfStock(),
    // Repeats every morning until the sale price is raised (or the product stops
    // selling) — a nag by design, so a shrinking margin can't be forgotten.
    getPurchasePriceRises().catch(() => []),
  ]);
  if (restock.length > 0) {
    const page = buildRestockPage(restock);
    await sendTelegramMessage(page.text, { replyMarkup: page.keyboard });
  }
  if (urgentOutOfStock.length > 0) {
    const allOutOfStock = await getOutOfStockRecentSellers();
    const page = buildOosPage(allOutOfStock);
    await sendTelegramMessage(page.text, { replyMarkup: page.keyboard });
  }
  if (yesterdaySoldOutOfStock.length > 0) {
    const page = buildYesterdaySoldOosPage(yesterdaySoldOutOfStock);
    await sendTelegramMessage(page.text, { replyMarkup: page.keyboard });
  }
  if (priceRises.length > 0) {
    const page = buildPriceRisePage(priceRises);
    await sendTelegramMessage(page.text, { replyMarkup: page.keyboard });
  }
  return {
    restock: restock.length,
    outOfStock: urgentOutOfStock.length,
    outOfStockYesterday: yesterdaySoldOutOfStock.length,
    priceRises: priceRises.length,
  };
}

async function runMarginCheck(): Promise<{ sent: boolean; count: number }> {
  const sales = await getLowMarginSalesAlerts(MARGIN_LOOKBACK_HOURS);
  if (sales.length === 0) return { sent: false, count: 0 };
  await sendTelegramMessage(formatLowMarginMessage(sales));
  return { sent: true, count: sales.length };
}

// Piggybacks on the "margin" cron (rather than its own schedule) because Vercel's
// Hobby plan caps a project at 2 cron jobs, both already spoken for by
// runStockCheck and runMarginCheck. The "margin" cron's time was moved to 21:00
// Tashkent specifically so this fires at the requested hour; it's a no-op on
// every day but the last of the month.
async function runMonthlyReport(): Promise<{ sent: boolean }> {
  if (!isLastDayOfMonthTashkent()) return { sent: false };
  const report = await getMonthlyComparisonReport();
  await sendTelegramMessage(formatMonthlyComparisonMessage(report));
  return { sent: true };
}

async function warmCompanyPage() {
  const today = todayYmd();
  const from = monthStartYmd();
  const results = await Promise.allSettled([
    getCompanyHealth(today, from),
    getDebtsData(),
    getNetProfitData(from, monthEndYmd()),
  ]);
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed) console.error(`[cron/warm] ${failed} company loaders failed`);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const type = req.nextUrl.searchParams.get("type");
  // Both daily crons keep the Supabase project awake (see pingSupabase).
  await pingSupabase().catch((err) => console.error("[cron] supabase ping failed", err));
  // Telegram bot paused: no alerts. The morning run still renews and pre-loads the site's data.
  if (TELEGRAM_PAUSED) {
    if (type === "stock") {
      expireCacheFromRoute();
      after(async () => {
        await warmCompanyPage();
        await warmSections();
      });
    }
    return NextResponse.json({ paused: true });
  }
  try {
    if (type === "stock") {
      // Morning run: report data is kept until "Yangilash" is pressed, so renew it
      // once a day here — the stock alerts need today's stock, not yesterday's.
      expireCacheFromRoute();
      const result = await runStockCheck();
      // Then pre-load every section so the first visits of the day are instant.
      // (Hobby allows only 2 crons, so this rides on the stock job.)
      after(async () => {
        await warmCompanyPage();
        await warmSections();
      });
      return NextResponse.json(result);
    }
    if (type === "margin") {
      const margin = await runMarginCheck();
      const monthly = await runMonthlyReport();
      return NextResponse.json({ margin, monthly });
    }
    return NextResponse.json({ error: "pass ?type=stock or ?type=margin" }, { status: 400 });
  } catch (err) {
    console.error("[cron/telegram]", err);
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
