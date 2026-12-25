import type { Env } from "./env";

export interface Button {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  text?: string;
  voice?: { file_id: string; duration: number; file_size?: number };
  audio?: { file_id: string; duration: number; file_size?: number };
  document?: { file_id: string; mime_type?: string; file_size?: number };
  caption?: string;
  /** Present when the message was forwarded from someone else. */
  forward_origin?: { type: string; sender_user?: { first_name?: string }; sender_user_name?: string };
  reply_to_message?: { message_id: number };
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data?: string; message?: TgMessage };
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function call<T>(env: Env, method: string, body: BodyInit, json: boolean): Promise<T | null> {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: json ? { "content-type": "application/json" } : undefined,
    body,
  });
  const data = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string } | null;
  if (!data?.ok) {
    console.log("telegram", method, res.status, data?.description);
    return null;
  }
  return data.result ?? null;
}

export interface SendOptions {
  caption?: string;
  buttons?: Button[][];
  replyTo?: number | null;
}

function extras(opts: SendOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (opts.buttons) out.reply_markup = { inline_keyboard: opts.buttons };
  if (opts.replyTo) out.reply_parameters = { message_id: opts.replyTo, allow_sending_without_reply: true };
  return out;
}

export async function sendText(env: Env, chatId: number, html: string, opts: SendOptions = {}): Promise<number | null> {
  const msg = await call<TgMessage>(
    env,
    "sendMessage",
    JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extras(opts) }),
    true,
  );
  return msg?.message_id ?? null;
}

export async function editText(env: Env, chatId: number, messageId: number, html: string, buttons: Button[][] = []): Promise<void> {
  await call(
    env,
    "editMessageText",
    JSON.stringify({ chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: buttons } }),
    true,
  );
}

export async function clearButtons(env: Env, chatId: number, messageId: number): Promise<void> {
  await call(env, "editMessageReplyMarkup", JSON.stringify({ chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }), true);
}

export async function sendVoice(env: Env, chatId: number, ogg: Uint8Array, opts: SendOptions = {}): Promise<number | null> {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("voice", new Blob([ogg], { type: "audio/ogg" }), "kalaji.ogg");
  const extra = extras(opts);
  if (opts.caption) {
    form.append("caption", opts.caption);
    form.append("parse_mode", "HTML");
  }
  if (extra.reply_parameters) form.append("reply_parameters", JSON.stringify(extra.reply_parameters));
  if (extra.reply_markup) form.append("reply_markup", JSON.stringify(extra.reply_markup));
  const msg = await call<TgMessage>(env, "sendVoice", form, false);
  return msg?.message_id ?? null;
}

export async function answerCallback(env: Env, id: string, text?: string): Promise<void> {
  await call(env, "answerCallbackQuery", JSON.stringify({ callback_query_id: id, text }), true);
}

export async function typing(env: Env, chatId: number): Promise<void> {
  await call(env, "sendChatAction", JSON.stringify({ chat_id: chatId, action: "typing" }), true);
}

/** Download a file Telegram holds. The audio passes through memory only and is never stored. */
export async function downloadFile(env: Env, fileId: string): Promise<Uint8Array> {
  const file = await call<{ file_path?: string }>(env, "getFile", JSON.stringify({ file_id: fileId }), true);
  if (!file?.file_path) throw new Error("Telegram would not give the file");
  const res = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`Telegram file download returned ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
