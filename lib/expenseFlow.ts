import "server-only";
import { analyzeReceiptPhoto, refineFromReply, type PriorExpenseState } from "./gemini";
import { downloadTelegramFile } from "./telegramFiles";
import { listMoneyAccounts, searchCounterparties, matchMoneyAccountByName, isCashMention, createExpenseDocument } from "./expenses";
import {
  getActiveDraft,
  cancelActiveDrafts,
  createDraft,
  updateDraft,
  getDraftById,
  type ExpenseDraftRow,
  type ExpenseDraftState,
} from "./expenseDrafts";
import { sendTelegramMessage, editTelegramMessage, escapeHtml, type InlineKeyboard } from "./telegram";

function money(n: number): string {
  return new Intl.NumberFormat("ru-RU").format(n);
}

async function resolveAccount(guess: string | null): Promise<{
  resolved: ExpenseDraftState["accountResolved"];
  missing: boolean;
  knownNames?: string[];
}> {
  if (!guess) return { resolved: null, missing: true };
  if (isCashMention(guess)) return { resolved: { kind: "cash" }, missing: false };
  const accounts = await listMoneyAccounts();
  const match = matchMoneyAccountByName(accounts, guess);
  if (match && match !== "ambiguous") return { resolved: { kind: "account", id: match.id, name: match.name }, missing: false };
  // Not found, or more than one account matched the mention — ask, listing what's actually in MoySklad.
  return { resolved: null, missing: true, knownNames: accounts.map((a) => a.name) };
}

async function resolveCounterparty(guess: string | null): Promise<{
  resolved: { id: string; name: string } | null;
  missing: boolean;
  candidates?: string[];
}> {
  if (!guess) return { resolved: null, missing: true };
  const matches = await searchCounterparties(guess);
  if (matches.length === 1) return { resolved: matches[0], missing: false };
  if (matches.length === 0) return { resolved: null, missing: true };
  return { resolved: null, missing: true, candidates: matches.map((m) => m.name) };
}

interface DraftInput {
  caption: string;
  amountSom: number | null;
  accountGuess: string | null;
  counterpartyGuess: string | null;
  purposeUz: string;
  photoFileId: string;
}

async function evaluate(input: DraftInput): Promise<{ state: ExpenseDraftState; missingQuestionUz: string | null }> {
  const [accountR, counterpartyR] = await Promise.all([
    resolveAccount(input.accountGuess),
    resolveCounterparty(input.counterpartyGuess),
  ]);

  const state: ExpenseDraftState = {
    caption: input.caption,
    amountSom: input.amountSom,
    accountGuess: input.accountGuess,
    accountResolved: accountR.resolved,
    counterpartyGuess: input.counterpartyGuess,
    counterpartyResolved: counterpartyR.resolved,
    purposeUz: input.purposeUz,
    photoFileId: input.photoFileId,
  };

  const missingParts: string[] = [];
  if (input.amountSom === null) missingParts.push("💰 qancha summa ekanligi");
  if (accountR.missing) {
    missingParts.push(
      accountR.knownNames && accountR.knownNames.length > 0
        ? `💳 qaysi hisobdan (mavjud: ${accountR.knownNames.map(escapeHtml).join(", ")}, yoki "naqd")`
        : '💳 qaysi hisobdan (karta nomi yoki "naqd")'
    );
  }
  if (counterpartyR.missing) {
    missingParts.push(
      counterpartyR.candidates && counterpartyR.candidates.length > 0
        ? `👤 kim uchun — bir nechtasi mos keldi: ${counterpartyR.candidates.map(escapeHtml).join(", ")} — qaysi biri?`
        : "👤 kim uchun/kimga (MoySkladdagi kontragent nomi)"
    );
  }

  if (missingParts.length === 0) return { state, missingQuestionUz: null };
  return { state, missingQuestionUz: `Aniqlashtirib bering:\n${missingParts.map((m) => `• ${m}`).join("\n")}` };
}

function confirmKeyboard(draftId: string): InlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "✅ Tasdiqlash", callback_data: `expc:${draftId}` },
        { text: "❌ Bekor qilish", callback_data: `expx:${draftId}` },
      ],
    ],
  };
}

function summaryText(state: ExpenseDraftState): string {
  const accountLine =
    state.accountResolved?.kind === "cash"
      ? "Naqd (kassa)"
      : state.accountResolved?.kind === "account"
        ? escapeHtml(state.accountResolved.name)
        : "-";
  return [
    "🧾 <b>Rasxod tayyor — tasdiqlaysizmi?</b>",
    "",
    `💰 Summa: <b>${money(state.amountSom ?? 0)}</b> so'm`,
    `💳 Hisob: <b>${accountLine}</b>`,
    `👤 Kimga: <b>${escapeHtml(state.counterpartyResolved?.name ?? "-")}</b>`,
    `📝 Sabab: ${escapeHtml(state.purposeUz || "-")}`,
  ].join("\n");
}

/** A photo (+ optional caption) arrived in an allowed chat — start a fresh expense draft. */
export async function handleReceiptPhoto(chatId: number, caption: string, photoFileId: string): Promise<void> {
  const chat = String(chatId);
  await cancelActiveDrafts(chat);

  const file = await downloadTelegramFile(photoFileId);
  const extraction = await analyzeReceiptPhoto({ caption, imageBytes: file.bytes, imageMime: file.mime });

  if (!extraction.isReceipt) {
    const reason = extraction.notReceiptReasonUz ? ` (${escapeHtml(extraction.notReceiptReasonUz)})` : "";
    await sendTelegramMessage(
      `🤔 Bu rasmda chek/kvitansiya aniq ko'rinmayapti${reason}.\n\nIltimos, chekning aniq va to'liq rasmini yuboring.`,
      { chatId: chat }
    );
    return;
  }

  const { state, missingQuestionUz } = await evaluate({
    caption,
    amountSom: extraction.amountSom,
    accountGuess: extraction.accountGuess,
    counterpartyGuess: extraction.counterpartyGuess,
    purposeUz: extraction.purposeUz,
    photoFileId,
  });

  const draft = await createDraft(chat, state);
  if (missingQuestionUz) {
    await sendTelegramMessage(missingQuestionUz, { chatId: chat });
    return;
  }
  await updateDraft(draft.id, { status: "confirming" });
  await sendTelegramMessage(summaryText(state), { chatId: chat, replyMarkup: confirmKeyboard(draft.id) });
}

/** A plain-text reply arrived in a chat that has a draft waiting on clarification. */
export async function handleClarifyingReply(draft: ExpenseDraftRow, reply: string): Promise<void> {
  const chat = draft.chat_id;
  const prior: PriorExpenseState = {
    amountSom: draft.state.amountSom,
    accountGuess: draft.state.accountGuess,
    counterpartyGuess: draft.state.counterpartyGuess,
    purposeUz: draft.state.purposeUz,
  };
  const extraction = await refineFromReply({ reply, prior });

  const { state, missingQuestionUz } = await evaluate({
    caption: `${draft.state.caption}\n${reply}`,
    amountSom: extraction.amountSom,
    accountGuess: extraction.accountGuess,
    counterpartyGuess: extraction.counterpartyGuess,
    purposeUz: extraction.purposeUz || draft.state.purposeUz,
    photoFileId: draft.state.photoFileId,
  });

  if (missingQuestionUz) {
    await updateDraft(draft.id, { state });
    await sendTelegramMessage(missingQuestionUz, { chatId: chat });
    return;
  }

  await updateDraft(draft.id, { state, status: "confirming" });
  await sendTelegramMessage(summaryText(state), { chatId: chat, replyMarkup: confirmKeyboard(draft.id) });
}

export { getActiveDraft };

/** "✅ Tasdiqlash" was pressed — actually write the document to MoySklad. */
export async function confirmDraft(draftId: string, chatId: string, messageId: number): Promise<void> {
  const draft = await getDraftById(draftId);
  // A draft can only be confirmed from the chat that created it.
  if (!draft || draft.chat_id !== chatId || draft.status !== "confirming") {
    await editTelegramMessage(chatId, messageId, "⏱ Bu so'rov eskirgan yoki allaqachon yakunlangan.");
    return;
  }

  const { state } = draft;
  if (!state.amountSom || !state.accountResolved) {
    await editTelegramMessage(chatId, messageId, "⚠️ Ma'lumot to'liq emas, qaytadan urinib ko'ring.");
    return;
  }

  try {
    const file = await downloadTelegramFile(state.photoFileId);
    const result = await createExpenseDocument(
      {
        sumSom: state.amountSom,
        account: state.accountResolved.kind === "cash" ? { kind: "cash" } : { kind: "account", id: state.accountResolved.id },
        counterpartyId: state.counterpartyResolved?.id,
        comment: state.purposeUz,
      },
      { filename: file.filename, bytes: file.bytes, mime: file.mime }
    );
    await updateDraft(draft.id, { status: "done" });
    await editTelegramMessage(
      chatId,
      messageId,
      `${summaryText(state)}\n\n✅ MoySkladga yozildi (${result.type === "cashout" ? "kassa chiqimi" : "bank/karta chiqimi"}).`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await editTelegramMessage(
      chatId,
      messageId,
      `${summaryText(state)}\n\n⚠️ MoySkladga yozishda xatolik:\n<code>${escapeHtml(message.slice(0, 500))}</code>`,
      confirmKeyboard(draft.id)
    );
  }
}

export async function cancelDraft(draftId: string, chatId: string, messageId: number): Promise<void> {
  const draft = await getDraftById(draftId);
  if (!draft || draft.chat_id !== chatId) return;
  await updateDraft(draft.id, { status: "cancelled" });
  await editTelegramMessage(chatId, messageId, "❌ Bekor qilindi.");
}
