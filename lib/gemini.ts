import "server-only";

// Google AI Studio's free tier (generous for this volume) — https://aistudio.google.com/apikey
const MODEL = "gemini-2.5-flash";

function apiKey(): string {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw new Error("GEMINI_API_KEY is not set");
  return k;
}

export interface ExpenseExtraction {
  isReceipt: boolean;
  notReceiptReasonUz: string | null;
  amountSom: number | null;
  /** Raw account/card name as mentioned, or "naqd" for cash, or null if not mentioned. */
  accountGuess: string | null;
  /** Raw person/organization name as mentioned, or null if not mentioned. */
  counterpartyGuess: string | null;
  purposeUz: string;
}

export interface PriorExpenseState {
  amountSom: number | null;
  accountGuess: string | null;
  counterpartyGuess: string | null;
  purposeUz: string | null;
}

const SCHEMA_HINT = `Javobni FAQAT quyidagi JSON formatda ber, hech qanday qo'shimcha matn, izoh yoki markdown belgisi qo'shma:
{
  "isReceipt": true yoki false,
  "notReceiptReasonUz": "agar rasm aniq chek/kvitansiya bo'lmasa yoki rasm umuman yuborilmagan bo'lsa qisqa sabab, aks holda null",
  "amountSom": summa_butun_son_som_da_yoki_null,
  "accountGuess": "foydalanuvchi aytgan karta/hisob nomi (masalan 'Humo', 'Uzcard'), yoki naqd/kassa bo'lsa aynan \\"naqd\\" so'zi, yoki hech narsa aytilmagan bo'lsa null",
  "counterpartyGuess": "xarajat kimga/kim uchun qilingani (odam yoki tashkilot ismi), aytilmagan bo'lsa null",
  "purposeUz": "chek tasvirlangan tarkibi va foydalanuvchi matni asosida, bu xarajat nima uchun qilinganini 1 qisqa va aniq jumlada o'zbek tilida yoz"
}`;

async function callGemini(parts: Array<Record<string, unknown>>): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey()}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
      }),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini javobida matn topilmadi");
  return text;
}

function parseExtraction(text: string): ExpenseExtraction {
  const parsed = JSON.parse(text) as Partial<ExpenseExtraction>;
  return {
    isReceipt: Boolean(parsed.isReceipt),
    notReceiptReasonUz: parsed.notReceiptReasonUz ?? null,
    amountSom: typeof parsed.amountSom === "number" ? parsed.amountSom : null,
    accountGuess: parsed.accountGuess ?? null,
    counterpartyGuess: parsed.counterpartyGuess ?? null,
    purposeUz: parsed.purposeUz ?? "",
  };
}

/** First pass: a receipt photo plus the caption the user wrote alongside it. */
export async function analyzeReceiptPhoto(opts: {
  caption: string;
  imageBytes: Buffer;
  imageMime: string;
}): Promise<ExpenseExtraction> {
  const prompt = [
    "Sen MoySklad buxgalteriya tizimiga xarajat (rasxod) yozuvini kiritishga yordam beradigan yordamchisan.",
    "Senga foydalanuvchi yuborgan chek/kvitansiya rasmi va unga yozilgan izoh beriladi.",
    `Foydalanuvchi izohi: "${opts.caption || "(yozilmagan)"}"`,
    "Avval rasm haqiqatan ham chek/kvitansiya (yoki to'lov tasdiqnomasi) ekanligini tekshir.",
    SCHEMA_HINT,
  ].join("\n\n");
  const text = await callGemini([
    { text: prompt },
    { inline_data: { mime_type: opts.imageMime, data: opts.imageBytes.toString("base64") } },
  ]);
  return parseExtraction(text);
}

/** Follow-up pass: user replied with plain text to the bot's clarifying question — no new image. */
export async function refineFromReply(opts: {
  reply: string;
  prior: PriorExpenseState;
}): Promise<ExpenseExtraction> {
  const prompt = [
    "Sen MoySklad buxgalteriya tizimiga xarajat (rasxod) yozuvini kiritishga yordam beradigan yordamchisan.",
    "Chekdan va avvalgi xabarlardan quyidagi ma'lumot yig'ilgan edi (ba'zilari hali noma'lum bo'lishi mumkin):",
    JSON.stringify(opts.prior),
    `Foydalanuvchi shunga javoban yozdi: "${opts.reply}"`,
    "Yangi xabardagi ma'lumotni avvalgisi bilan birlashtirib, to'liqlangan holatni qaytar (avvalgi ma'lumotlar foydalanuvchi aniq boshqacha narsa aytmagan bo'lsa saqlanib qolsin).",
    "isReceipt har doim true qaytar (chek haqiqatan tekshirilgan, bu faqat ma'lumotni to'ldirish bosqichi).",
    SCHEMA_HINT,
  ].join("\n\n");
  const text = await callGemini([{ text: prompt }]);
  return parseExtraction(text);
}
