import { NextRequest, NextResponse } from "next/server";
import {
  getOutOfStockRecentSellers,
  getYesterdaySoldNowOutOfStock,
  getRestockAlerts,
  getLowMarginProducts,
  getStockMoneyData,
  getStockBucketProducts,
  getStaleDebtors30d,
  getDormantDebtors3mo,
  getPurchasePriceRises,
  getPurchasePlan,
  STOCK_BUCKET_LABELS,
  type StockValueBucket,
} from "@/lib/reports";
import {
  sendTelegramMessage,
  editTelegramMessage,
  answerCallbackQuery,
  sendPlaceholder,
  isAllowedTelegramChat,
  escapeHtml,
  OUT_OF_STOCK_BUTTON_LABEL,
  STOCK_MONEY_BUTTON_LABEL,
  LOW_MARGIN_PRODUCTS_BUTTON_LABEL,
  CRM_BUTTON_LABEL,
  PRODUCT_ANALYSIS_BUTTON_LABEL,
  PURCHASE_PLAN_BUTTON_LABEL,
  MAIN_KEYBOARD,
  type InlineKeyboard,
  TELEGRAM_PAUSED,
} from "@/lib/telegram";
import {
  buildOosPage,
  buildYesterdaySoldOosPage,
  buildRestockPage,
  buildLowMarginProductsPage,
  buildStockBucketPage,
  buildDebtor30Page,
  buildDebtor3moPage,
  buildPriceRisePage,
  buildPurchasePlanPage,
  formatStockMoneyMessage,
  encodePageCallback,
  parsePageCallback,
  type Page,
} from "@/lib/alertMessages";
import { safeEqual } from "@/lib/auth";
import { handleReceiptPhoto, handleClarifyingReply, confirmDraft, cancelDraft, getActiveDraft } from "@/lib/expenseFlow";

export const dynamic = "force-dynamic";
// The debtor lists page through MoySklad reports that are slow on this account;
// give the function room to finish instead of Vercel cutting it off mid-fetch.
export const maxDuration = 60;

interface TelegramUpdate {
  message?: {
    chat: { id: number };
    text?: string;
    caption?: string;
    photo?: { file_id: string }[];
    from?: { first_name?: string; last_name?: string; username?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat: { id: number }; message_id: number };
  };
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || secret.length < 16) return false;
  return safeEqual(req.headers.get("x-telegram-bot-api-secret-token") ?? "", secret);
}

const STOCK_BUCKETS: StockValueBucket[] = ["fast", "normal", "slow", "dead"];

const STOCK_BUCKET_KEYBOARD: InlineKeyboard = {
  inline_keyboard: STOCK_BUCKETS.map((bucket) => [
    { text: STOCK_BUCKET_LABELS[bucket], callback_data: encodePageCallback("bucket", bucket, 0) },
  ]),
};

const CRM_URL = "https://moybusiness-ummed.vercel.app/crm";

const CRM_KEYBOARD: InlineKeyboard = {
  inline_keyboard: [
    [{ text: "🕐 30 kun to'lov qilmagan qarzdorlar", callback_data: encodePageCallback("debtor30", "-", 0) }],
    [{ text: "💤 3 oy to'lov ham, xarid ham yo'q", callback_data: encodePageCallback("debtor3mo", "-", 0) }],
    [{ text: "📊 Mijozlar bo'yicha to'liq tahlil", url: CRM_URL }],
  ],
};

const ANALYTICS_URL = "https://moybusiness-ummed.vercel.app/analytics";

const PRODUCT_ANALYSIS_KEYBOARD: InlineKeyboard = {
  inline_keyboard: [[{ text: "🔗 To'liq tahlil bilan tanishish", url: ANALYTICS_URL }]],
};

/** Replaces the "⏳ Yuklanmoqda…" placeholder with the real result once it's ready. */
async function deliver(chatId: number, placeholderId: number | null, text: string, keyboard?: InlineKeyboard) {
  if (placeholderId !== null) {
    await editTelegramMessage(String(chatId), placeholderId, text, keyboard);
  } else {
    // Placeholder send failed for some reason — still deliver the result.
    await sendTelegramMessage(text, { chatId: String(chatId), replyMarkup: keyboard });
  }
}

async function handleMessage(chatId: number, text: string) {
  if (text === "/start") {
    await sendTelegramMessage("Salom! Quyidagi tugmalar orqali ombor holatini tekshirishingiz mumkin.", {
      chatId: String(chatId),
      replyMarkup: MAIN_KEYBOARD,
    });
  } else if (text === OUT_OF_STOCK_BUTTON_LABEL) {
    const placeholderId = await sendPlaceholder(String(chatId));
    const rows = await getOutOfStockRecentSellers();
    const page = buildOosPage(rows);
    await deliver(chatId, placeholderId, page.text, page.keyboard);
  } else if (text === PURCHASE_PLAN_BUTTON_LABEL) {
    const placeholderId = await sendPlaceholder(String(chatId));
    const page = buildPurchasePlanPage(await getPurchasePlan());
    await deliver(chatId, placeholderId, page.text, page.keyboard);
  } else if (text === LOW_MARGIN_PRODUCTS_BUTTON_LABEL) {
    const placeholderId = await sendPlaceholder(String(chatId));
    const rows = await getLowMarginProducts();
    const page = buildLowMarginProductsPage(rows);
    await deliver(chatId, placeholderId, page.text, page.keyboard);
  } else if (text === STOCK_MONEY_BUTTON_LABEL) {
    const placeholderId = await sendPlaceholder(String(chatId));
    const data = await getStockMoneyData();
    await deliver(chatId, placeholderId, formatStockMoneyMessage(data), STOCK_BUCKET_KEYBOARD);
  } else if (text === CRM_BUTTON_LABEL) {
    await sendTelegramMessage("👥 <b>CRM</b>\n\nQaysi qarzdorlar ro'yxatini ko'rmoqchisiz?", {
      chatId: String(chatId),
      replyMarkup: CRM_KEYBOARD,
    });
  } else if (text === PRODUCT_ANALYSIS_BUTTON_LABEL) {
    await sendTelegramMessage("📊 <b>Mahsulotlar bo'yicha tahlil</b>\n\nSotuvlar, marja va ABC-tahlil — havola orqali to'liq tahlil bilan tanishing.", {
      chatId: String(chatId),
      replyMarkup: PRODUCT_ANALYSIS_KEYBOARD,
    });
  }
}

const KNOWN_COMMANDS = new Set([
  "/start",
  OUT_OF_STOCK_BUTTON_LABEL,
  STOCK_MONEY_BUTTON_LABEL,
  LOW_MARGIN_PRODUCTS_BUTTON_LABEL,
  CRM_BUTTON_LABEL,
  PRODUCT_ANALYSIS_BUTTON_LABEL,
  PURCHASE_PLAN_BUTTON_LABEL,
]);

/**
 * If this chat has an expense draft waiting on a clarifying answer (and the text
 * isn't one of the bot's own menu buttons/commands), treats it as that answer and
 * returns true so the caller skips the normal button-text handling.
 */
async function handleAsClarifyingReply(chatId: number, text: string): Promise<boolean> {
  if (KNOWN_COMMANDS.has(text)) return false;
  const draft = await getActiveDraft(String(chatId));
  if (!draft || draft.status !== "collecting") return false;
  await handleClarifyingReply(draft, text);
  return true;
}

/**
 * Runs an expense-flow step and, on failure (Gemini/MoySklad/Supabase down or
 * misconfigured), tells the sender directly instead of silently vanishing —
 * they're actively waiting for a reply to the receipt/answer they just sent.
 */
async function reportExpenseFlowErrors<T>(chatId: number, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await sendTelegramMessage(`⚠️ Xatolik yuz berdi:\n<code>${escapeHtml(message.slice(0, 400))}</code>`, {
      chatId: String(chatId),
    }).catch(() => undefined);
    return undefined;
  }
}

async function fetchPage(kind: string, param: string, offset: number): Promise<Page | null> {
  if (kind === "restock") {
    return buildRestockPage(await getRestockAlerts(), offset);
  }
  if (kind === "oos") {
    return buildOosPage(await getOutOfStockRecentSellers(), offset);
  }
  if (kind === "oosYesterday") {
    return buildYesterdaySoldOosPage(await getYesterdaySoldNowOutOfStock(), offset);
  }
  if (kind === "lowmargin") {
    return buildLowMarginProductsPage(await getLowMarginProducts(), offset);
  }
  if (kind === "bucket" && STOCK_BUCKETS.includes(param as StockValueBucket)) {
    const bucket = param as StockValueBucket;
    return buildStockBucketPage(bucket, STOCK_BUCKET_LABELS[bucket], await getStockBucketProducts(bucket), offset);
  }
  if (kind === "debtor30") {
    return buildDebtor30Page(await getStaleDebtors30d(), offset);
  }
  if (kind === "debtor3mo") {
    return buildDebtor3moPage(await getDormantDebtors3mo(), offset);
  }
  if (kind === "pricerise") {
    return buildPriceRisePage(await getPurchasePriceRises(), offset);
  }
  if (kind === "purchase") {
    return buildPurchasePlanPage(await getPurchasePlan(), offset);
  }
  return null;
}

async function handleCallbackQuery(callbackQueryId: string, chatId: number, messageId: number, data: string) {
  await answerCallbackQuery(callbackQueryId);

  const expenseMatch = /^(expc|expx):(.+)$/.exec(data);
  if (expenseMatch) {
    const [, action, draftId] = expenseMatch;
    if (action === "expc") await confirmDraft(draftId, String(chatId), messageId);
    else await cancelDraft(draftId, String(chatId), messageId);
    return;
  }

  const parsed = parsePageCallback(data);
  if (!parsed) return;
  // Explicit "please wait" edit — Telegram's own button spinner clears after a
  // few seconds on slow requests, so it isn't a reliable indicator by itself.
  await editTelegramMessage(String(chatId), messageId, "⏳ Yuklanmoqda…");
  const page = await fetchPage(parsed.kind, parsed.param, parsed.offset);
  if (!page) return;
  // "Keyingisi ➡️" replaces the same message in place instead of piling up new ones.
  await editTelegramMessage(String(chatId), messageId, page.text, page.keyboard);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Bot paused: accept the update (so Telegram doesn't keep retrying it) and do nothing.
  if (TELEGRAM_PAUSED) return NextResponse.json({ ok: true, paused: true });

  const update = (await req.json().catch(() => null)) as TelegramUpdate | null;

  try {
    const msg = update?.message;
    const photo = msg?.photo;
    const bestPhoto = photo && photo.length > 0 ? photo[photo.length - 1] : undefined;

    if (bestPhoto && msg && isAllowedTelegramChat(msg.chat.id)) {
      // A receipt photo (optionally captioned "rasxod, shu kartadan, shuncha, shu odamga ...") —
      // starts (or restarts) an expense draft instead of any of the report buttons below.
      // Reports failures into the chat (instead of just the swallow-all catch below) since
      // the sender is actively waiting on a reply to what they just sent.
      await reportExpenseFlowErrors(msg.chat.id, () => handleReceiptPhoto(msg.chat.id, msg.caption ?? "", bestPhoto.file_id));
    } else if (
      msg?.text &&
      isAllowedTelegramChat(msg.chat.id) &&
      !(await reportExpenseFlowErrors(msg.chat.id, () => handleAsClarifyingReply(msg.chat.id, msg.text!)))
    ) {
      await handleMessage(msg.chat.id, msg.text);
    } else if (update?.message?.text === "/start" && update.message.chat.id !== undefined) {
      // Not on the allowed list yet: hand back the chat id (harmless — no business
      // data) so the owner can add it to TELEGRAM_CHAT_IDS without digging through logs.
      const from = update.message.from;
      const name = [from?.first_name, from?.last_name].filter(Boolean).join(" ") || "noma'lum";
      // eslint-disable-next-line no-console
      console.log(
        `[telegram] unauthorized /start — chatId=${update.message.chat.id} name="${name}" username=${from?.username ?? "-"}`
      );
      await sendTelegramMessage(
        `Sizning chat ID'ingiz: <code>${update.message.chat.id}</code>\n\nBuni administratorga yuboring — u sizni ro'yxatga qo'shgach, botdan foydalana olasiz.`,
        { chatId: String(update.message.chat.id) }
      );
    } else if (
      update?.callback_query?.data &&
      update.callback_query.message &&
      isAllowedTelegramChat(update.callback_query.message.chat.id)
    ) {
      const { chat, message_id } = update.callback_query.message;
      await handleCallbackQuery(update.callback_query.id, chat.id, message_id, update.callback_query.data);
    } else if (update?.callback_query) {
      // Still ack unauthorized button presses so the pressing user's client doesn't spin.
      await answerCallbackQuery(update.callback_query.id);
    }
  } catch {
    // Swallow errors here — Telegram retries a non-200 response, and a transient
    // MoySklad failure shouldn't turn into a retry storm against the bot API.
  }

  // Telegram expects a fast 200 regardless of what we did with the update.
  return NextResponse.json({ ok: true });
}
