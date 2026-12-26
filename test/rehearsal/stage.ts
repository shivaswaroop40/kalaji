// A stage for the bot: a fake Telegram, a fake clock and a local database, with the real
// ChatStore and the real Sarvam models in the middle. Each scene ends up as a transcript.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";
import { ChatStore } from "../../src/chat";

const CHAT_ID = 111;
const realFetch = globalThis.fetch;

interface Sent {
  id: number;
  text: string;
  buttons: { text: string; callback_data?: string; url?: string }[][];
}

function secrets(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".dev.vars", "utf8").split("\n")) {
    const m = /^(\w+)="?(.*?)"?$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function plain(html: string): string {
  return html
    .replace(/<blockquote[^>]*>/g, "\n> ")
    .replace(/<\/blockquote>/g, "\n")
    .replace(/<b>|<\/b>/g, "**")
    .replace(/<i>|<\/i>/g, "_")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export class Stage {
  private stores = new Map<string, { store: ChatStore; alarm: number | null }>();
  private sent: Sent[] = [];
  private lines: string[] = [];
  private nextMsg = 1000;
  private nextUpdate = 1;
  private env: any;
  private without105b = false;
  now: number;

  constructor(private title: string, startIso: string, vars: Record<string, string> = {}) {
    this.now = Date.parse(startIso);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(this.now);
    this.env = {
      ...secrets(),
      SETUP_CODE: "rehearsal",
      HOME_TZ: "Europe/Stockholm",
      THEIR_TZ: "Asia/Kolkata",
      PUBLIC_DEMO: "false",
      TTS_MODEL: "bulbul:v3",
      TTS_SPEAKER: "neha",
      ...vars,
      CHAT: { idFromName: (name: string) => name, get: (name: string) => ({ fetch: (url: string, init?: RequestInit) => this.entry(name).store.fetch(new Request(url, init)) }) },
    };
    globalThis.fetch = ((input: any, init?: any) => this.fetch(String(input?.url ?? input), init)) as typeof fetch;
    this.lines.push(`# ${title}`, "", `_Starts ${this.clock()}. The person is in Stockholm; their people are in India._`, "");
  }

  private entry(name: string) {
    let e = this.stores.get(name);
    if (!e) {
      const db = new DatabaseSync(":memory:");
      const holder = { store: null as unknown as ChatStore, alarm: null as number | null };
      const sql = {
        exec: (query: string, ...args: unknown[]) => {
          const many = args.length === 0 && query.trim().replace(/;\s*$/, "").includes(";");
          if (many) {
            db.exec(query);
            return { toArray: () => [] };
          }
          const rows = db.prepare(query).all(...(args as any[]));
          return { toArray: () => rows };
        },
      };
      const ctx = { storage: { sql, setAlarm: async (t: number) => void (holder.alarm = t), deleteAlarm: async () => void (holder.alarm = null), getAlarm: async () => holder.alarm } };
      holder.store = new ChatStore(ctx as any, this.env);
      this.stores.set(name, holder);
      e = holder;
    }
    return e;
  }

  private clock(): string {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(this.now);
  }

  // ---- the outside world ---------------------------------------------------

  private async fetch(url: string, init?: any): Promise<Response> {
    // A rehearsed voice note carries its words in the file id; transcription hands them back.
    // A rehearsed photo is a picture in the fixtures folder, and it is really read by Document AI.
    if (url.includes("/file/bot") && decodeURIComponent(url).includes("photo:")) return new Response(readFileSync(`test/rehearsal/fixtures/${decodeURIComponent(url).split("photo:")[1]}`));
    // A rehearsed recording is a real Ogg file in the fixtures folder, and it is really written out by Dictate.
    if (url.includes("/file/bot") && decodeURIComponent(url).includes("audio:")) return new Response(readFileSync(`test/rehearsal/fixtures/${decodeURIComponent(url).split("audio:")[1]}`));
    if (url.includes("/file/bot")) return new Response(decodeURIComponent(url).split("said:")[1] ?? "");
    // A scene can take Sarvam 105B away, to see the stand-in on Token Factory do the work.
    if (this.without105b && url.endsWith("/chat/completions") && JSON.parse(init.body).model === "sarvam-105b") return new Response("the model is overloaded", { status: 503 });
    if (url.endsWith("/speech-to-text")) return Response.json({ transcript: new TextDecoder().decode(await (init.body.get("file") as Blob).arrayBuffer()), language_code: "kn-IN" });
    if (url.includes("api.telegram.org")) return this.telegram(url.split("/").pop()!, init?.body);
    if (url.endsWith("/text-to-speech")) {
      // The voice is not synthesised in rehearsal; what it would say is written down instead.
      const body = JSON.parse(init.body);
      this.lines.push(`> 🔊 _spoken (${body.target_language_code}):_ ${body.text}`, "");
      return Response.json({ audios: [Buffer.from("OggS").toString("base64")] });
    }
    return realFetch(url, init);
  }

  private async telegram(method: string, body: any): Promise<Response> {
    const field = (k: string) => (body instanceof FormData ? body.get(k) : JSON.parse(body)[k]);
    const markup = () => {
      const raw = field("reply_markup");
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return (parsed?.inline_keyboard ?? []) as Sent["buttons"];
    };
    const show = (text: string, buttons: Sent["buttons"], prefix = "") => {
      const keys = buttons.map((row) => row.map((b) => `[${b.text}${b.url ? " ↗" : ""}]`).join(" ")).join("\n");
      this.lines.push(`**Kalaji:** ${prefix}${plain(text)}${keys ? `\n\n\`${keys.replace(/\n/g, "`\n`")}\`` : ""}`, "");
      for (const row of buttons) for (const b of row) if (b.url) this.lines.push(`> ↗ ${decodeURIComponent(b.url)}`, "");
    };
    if (method === "sendDocument") {
      const doc = (body as FormData).get("document") as unknown as File;
      this.lines.push("**Kalaji:** 📎 _" + doc.name + "_", "", "```", (await doc.text()).replace(/\r\n /g, "").replace(/\r/g, "").trim(), "```", "");
    }
    if (method === "sendMessage" || method === "sendVoice" || method === "sendDocument") {
      const msg: Sent = { id: this.nextMsg++, text: String(field(method === "sendMessage" ? "text" : "caption") ?? ""), buttons: markup() };
      this.sent.push(msg);
      show(msg.text, msg.buttons, method === "sendVoice" ? "🎙 _voice note_\n\n" : "");
      return Response.json({ ok: true, result: { message_id: msg.id } });
    }
    if (method === "editMessageText") {
      const msg = this.sent.find((m) => m.id === field("message_id"));
      if (msg) Object.assign(msg, { text: field("text"), buttons: markup() });
      show(String(field("text")), markup(), "_(message changed to)_ ");
    }
    if (method === "editMessageReplyMarkup") {
      const msg = this.sent.find((m) => m.id === field("message_id"));
      if (msg) {
        msg.buttons = markup();
        if (msg.buttons.length) this.lines.push(`_(the buttons change to)_ \`${msg.buttons.map((row) => row.map((b) => `[${b.text}]`).join(" ")).join("` `")}\``, "");
      }
    }
    if (method === "getFile") return Response.json({ ok: true, result: { file_path: encodeURIComponent(String(field("file_id"))) } });
    return Response.json({ ok: true, result: true });
  }

  // ---- what the person does ------------------------------------------------

  private async deliver(update: object): Promise<void> {
    const e = this.entry(String(CHAT_ID));
    await e.store.fetch(new Request("https://chat/update", { method: "POST", body: JSON.stringify({ update_id: this.nextUpdate++, ...update }) }));
    await this.runDue();
  }

  private async runDue(): Promise<void> {
    const e = this.entry(String(CHAT_ID));
    for (let i = 0; i < 6 && e.alarm !== null && e.alarm <= this.now; i++) {
      e.alarm = null;
      await e.store.alarm();
    }
  }

  /** The person types or says something. `replyToLast` answers Kalaji's last message; `from` marks it as forwarded. */
  async user(text: string, opts: { replyToLast?: boolean; from?: string; voice?: boolean } = {}): Promise<void> {
    this.lines.push(`**You${opts.voice ? " 🎤" : ""}${opts.from ? ` (forwarding ${opts.from})` : ""}${opts.replyToLast ? " (replying to the reminder)" : ""}:** ${text}`, "");
    const last = this.sent[this.sent.length - 1];
    await this.deliver({
      message: {
        message_id: this.nextMsg++,
        chat: { id: CHAT_ID, type: "private" },
        ...(opts.voice ? { voice: { file_id: `said:${text}`, duration: 10 } } : { text }),
        ...(opts.replyToLast && last ? { reply_to_message: { message_id: last.id } } : {}),
        ...(opts.from ? { forward_origin: { type: "user", sender_user: { first_name: opts.from } } } : {}),
      },
    });
  }

  /** Send a recorded voice note from the fixtures folder. */
  async recording(file: string, seconds: number): Promise<void> {
    this.lines.push(`**You 🎤** _(a ${seconds}-second voice note: ${file})_`, "");
    await this.deliver({ message: { message_id: this.nextMsg++, chat: { id: CHAT_ID, type: "private" }, voice: { file_id: `audio:${file}`, duration: seconds, file_size: 150_000 } } });
  }

  /** From here on in this scene, Sarvam 105B answers every request with an error. */
  lose105b(): void {
    this.without105b = true;
    this.lines.push("_(From here on, Sarvam 105B is made to fail.)_", "");
  }

  /** Send a photo from the fixtures folder, with or without a caption. */
  async photo(file: string, caption = ""): Promise<void> {
    this.lines.push(`**You** _(send a photo: ${file})_${caption ? ` ${caption}` : ""}`, "");
    await this.deliver({ message: { message_id: this.nextMsg++, chat: { id: CHAT_ID, type: "private" }, photo: [{ file_id: `photo:${file}`, width: 900, height: 1200, file_size: 60_000 }], ...(caption ? { caption } : {}) } });
  }

  /** Pick a Telegram contact in the picker that "/link" opens. */
  async pick(name: string, username?: string): Promise<void> {
    this.lines.push(`**You** _(pick ${name} in Telegram's contact list)_`, "");
    await this.deliver({ message: { message_id: this.nextMsg++, chat: { id: CHAT_ID, type: "private" }, users_shared: { request_id: 1, users: [{ user_id: 555001, first_name: name, username }] } } });
  }

  /** Send a contact card, the way Telegram's "share contact" does. */
  async card(phone: string, name: string): Promise<void> {
    this.lines.push(`**You** _(share ${name}'s contact card: ${phone})_`, "");
    await this.deliver({ message: { message_id: this.nextMsg++, chat: { id: CHAT_ID, type: "private" }, contact: { phone_number: phone, first_name: name } } });
  }

  /** Tap the n-th button (counting from 1, row by row) on the newest message that has buttons. */
  async tap(n: number): Promise<void> {
    const msg = [...this.sent].reverse().find((m) => m.buttons.flat().some((b) => b.callback_data));
    const button = msg?.buttons.flat()[n - 1];
    if (!msg || !button?.callback_data) {
      this.lines.push(`_(no button ${n} to tap)_`, "");
      return;
    }
    this.lines.push(`**You tap:** [${button.text}]`, "");
    await this.deliver({ callback_query: { id: "cb", data: button.callback_data, message: { message_id: msg.id, chat: { id: CHAT_ID, type: "private" } } } });
  }

  /** Let time pass until Kalaji next has something to do. */
  async wait(): Promise<void> {
    const e = this.entry(String(CHAT_ID));
    if (e.alarm === null) {
      this.lines.push("_(nothing scheduled)_", "");
      return;
    }
    if (e.alarm > this.now) {
      this.now = e.alarm;
      vi.setSystemTime(this.now);
      this.lines.push(`---`, `⏱ _${this.clock()}_`, "");
    }
    await this.runDue();
  }

  async claim(city = "Stockholm"): Promise<void> {
    await this.user("/start rehearsal");
    await this.user(`/city ${city}`);
  }

  finish(): string {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
    const text = this.lines.join("\n") + "\n";
    mkdirSync("rehearsal-out", { recursive: true });
    writeFileSync(`rehearsal-out/${this.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`, text);
    return text;
  }
}
