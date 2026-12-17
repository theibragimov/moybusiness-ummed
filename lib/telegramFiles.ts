import "server-only";
import { TELEGRAM_PAUSED } from "./telegram";

function token(): string {
  if (TELEGRAM_PAUSED) throw new Error("Telegram bot is paused");
  const t = process.env.TELEGRAM_BOT_TOKEN;
  if (!t) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  return t;
}

export interface TelegramFile {
  bytes: Buffer;
  mime: string;
  filename: string;
}

/** Downloads a Telegram-hosted file (photo/document) by its file_id. */
export async function downloadTelegramFile(fileId: string): Promise<TelegramFile> {
  const infoRes = await fetch(`https://api.telegram.org/bot${token()}/getFile?file_id=${fileId}`);
  if (!infoRes.ok) throw new Error(`Telegram getFile: ${infoRes.status}`);
  const info = (await infoRes.json()) as { result?: { file_path?: string } };
  const path = info.result?.file_path;
  if (!path) throw new Error("Telegram getFile: file_path yo'q");

  const fileRes = await fetch(`https://api.telegram.org/file/bot${token()}/${path}`);
  if (!fileRes.ok) throw new Error(`Telegram fayl yuklash: ${fileRes.status}`);
  const bytes = Buffer.from(await fileRes.arrayBuffer());

  const filename = path.split("/").pop() ?? "receipt.jpg";
  const ext = filename.split(".").pop()?.toLowerCase();
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return { bytes, mime, filename };
}
