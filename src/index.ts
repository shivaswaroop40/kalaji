// ಕಾಳಜಿ · Kalaji. Say it once, in your own language; Kalaji carries it until it's done.
//
// The Worker is a thin front door: it checks that an update really came from
// Telegram, then hands it to that chat's own ChatStore.

import { sameString, type Env } from "./env";
import type { TgUpdate } from "./telegram";

export { ChatStore } from "./chat";

// A plain counter per visitor, held in this Worker's memory. Cloudflare runs several copies
// of the Worker, each with its own counter, so the real ceiling is a few times this number.
// Cloudflare's own rate-limit binding is consulted as well; it is approximate too.
const hits = new Map<string, { n: number; until: number }>();
function overLimit(key: string, limit: number): boolean {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const h = hits.get(key);
  if (!h || h.until < now) {
    hits.set(key, { n: 1, until: now + 60_000 });
    return false;
  }
  h.n++;
  return h.n > limit;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const tooMany = () => new Response("Too many requests", { status: 429, headers: { "retry-after": "60" } });
    if (Number(request.headers.get("content-length") ?? "0") > 100_000) return new Response("Too large", { status: 413 });

    // Telegram webhook.
    if (request.method === "POST" && url.pathname === "/tg") {
      const secret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
      if (!env.WEBHOOK_SECRET || !sameString(secret, env.WEBHOOK_SECRET)) {
        if (overLimit(ip, 10) || !(await env.IP_LIMIT.limit({ key: ip })).success) return tooMany();
        return new Response("forbidden", { status: 403 });
      }
      const update = (await request.json()) as TgUpdate;
      const chat = update.message?.chat ?? update.callback_query?.message?.chat;
      // Private chats only: Kalaji talks to one person, never to a group.
      // Over the limit: tell Telegram "ok" so it does not retry, and drop the update.
      if (chat && chat.type === "private" && (await env.CHAT_LIMIT.limit({ key: String(chat.id) })).success) {
        const store = env.CHAT.get(env.CHAT.idFromName(String(chat.id)));
        await store.fetch("https://chat/update", { method: "POST", body: JSON.stringify(update) });
      }
      return new Response("ok");
    }

    if (overLimit(ip, 10) || !(await env.IP_LIMIT.limit({ key: ip })).success) return tooMany();

    // The Message button: record that the person acted, then open WhatsApp with the draft.
    if (url.pathname === "/health") return new Response("ok");
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
