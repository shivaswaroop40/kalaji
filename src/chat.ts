// One ChatStore per Telegram chat. It holds that person's threads in its own
// SQLite database and uses a single alarm as its clock: the alarm drains the
// inbox of Telegram updates, sends the check-ins that are due, and asks how
// they went.

import { DurableObject } from "cloudflare:workers";
import { type Env } from "./env";
import { sameKin } from "./names";
import { type News, type Bill, type Medicine, readMemo, readPhoto, readPaper, forDoctor, askLater, pickFirst, inScriptOf, hasOwnScript, canSpeak, OverBudget, aboutToCall, answerQuestion, detectLanguage, extractFollowups, makeInformal, postponeTo, reviseFollowup, findTimeZone, LANGUAGES, readOutcome, speak, toLanguage, transcribe, worthCheckingIn, type Followup } from "./sarvam";
import { answerCallback, clearButtons, downloadFile, editText, esc, sendText, sendVoice, typing, type Button, type TgMessage, type TgUpdate, sendFile, askForContact, sendAndHideKeyboard, setButtons } from "./telegram";
import { googleLink, icsFile, type CalEvent } from "./calendar";
import { fmtWhen } from "./when";
import { looksLikePhone, waDigits } from "./phone";
import { vagueDay, addDays, calendarLines, localParts, parseYmd, planCheckins, slotFor, weekdayContradicts, ymd, zonedToUtc, type PlannedCheckin, type Zones } from "./time";

const MIN = 60_000;
const KEEP_ABOVE = 0.35; // Prism probability below which an entry is not offered for saving

interface ThreadRow {
  id: number;
  person: string;
  relation: "family" | "friend" | "other";
  title: string;
  event_date: string | null;
  memo_msg: number | null;
  status: string;
  demo: number;
  lang: string | null;
  repeat: string | null;
  title_own: string | null;
  event_time: string | null;
  /** 1 for a question asked once, a week on (a good thing, or what an answer set going). Nothing is chained onto it. */
  gentle?: number | null;
  /** 'pay' or 'stock': asked about before its day. */
  kind?: string | null;
  /** Someone else who is seeing to this for the person. The question goes to them. */
  handler?: string | null;
  call_time: string | null;
  call_zone: string | null;
  created_at: number;
}

interface CheckinRow {
  id: number;
  thread_id: number;
  due_at: number;
  /** 'doctor' is the note sent the day before a doctor's visit. It asks nothing back. */
  label: PlannedCheckin["label"] | "doctor";
  status: "pending" | "sent" | "acted" | "asked" | "done" | "skipped";
  followup_at: number | null;
  draft: string | null;
  card_msg: number | null;
}

type Awaiting =
  | { kind: "outcome"; checkin: number; msg?: number | null; at?: number }
  | { kind: "fix"; thread: number }
  | { kind: "from"; text: string; msg: number }
  | { kind: "name"; thread: number }
  | { kind: "bill"; bill: Bill; msg: number }
  | { kind: "meds"; meds: Medicine[]; dated: string; msg: number }
  | { kind: "link"; person: string }
  | null;

export class ChatStore extends DurableObject<Env> {
  private sql: SqlStorage;
  /** Set by a correction just before the corrected thing is saved again: the id it had. */
  private reuseId: number | null = null;
  private recent: number[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A copy of its own, so that marking this chat as a guest's does not mark anyone else's.
    this.env = Object.create(env) as Env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER UNIQUE, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS threads (id INTEGER PRIMARY KEY AUTOINCREMENT, person TEXT NOT NULL, relation TEXT NOT NULL, title TEXT NOT NULL,
        event_date TEXT, memo_msg INTEGER, status TEXT NOT NULL DEFAULT 'open', demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL, due_at INTEGER NOT NULL, label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', followup_at INTEGER, draft TEXT, card_msg INTEGER);
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER, person TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS contacts (person TEXT PRIMARY KEY, tg_id INTEGER NOT NULL, username TEXT, name TEXT);
      CREATE TABLE IF NOT EXISTS phones (person TEXT PRIMARY KEY, phone TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tr (lang TEXT NOT NULL, src TEXT NOT NULL, out TEXT NOT NULL, PRIMARY KEY (lang, src));
    `);
    // Reminders whose thread is gone can never be sent; clear them out.
    // Notes with thread 0 stand on their own ("Thatha is fine") and are kept.
    for (const table of ["checkins", "items", "notes"]) this.sql.exec(`DELETE FROM ${table} WHERE thread_id != 0 AND thread_id NOT IN (SELECT id FROM threads)`);
    for (const column of ["lang TEXT", "repeat TEXT", "title_own TEXT", "event_time TEXT", "call_time TEXT", "call_zone TEXT", "gentle INTEGER", "kind TEXT", "handler TEXT"]) {
      try {
        this.sql.exec(`ALTER TABLE threads ADD COLUMN ${column}`);
      } catch {
        // already there
      }
    }
  }

  // ---- small helpers -------------------------------------------------------

  private rows<T>(query: string, ...args: unknown[]): T[] {
    return this.sql.exec(query, ...(args as SqlStorageValue[])).toArray() as unknown as T[];
  }
  private one<T>(query: string, ...args: unknown[]): T | null {
    return this.rows<T>(query, ...args)[0] ?? null;
  }
  private get(k: string): string | null {
    return this.one<{ v: string }>("SELECT v FROM meta WHERE k = ?", k)?.v ?? null;
  }
  private set(k: string, v: string | null): void {
    if (v === null) this.sql.exec("DELETE FROM meta WHERE k = ?", k);
    else this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v);
  }
  private get chatId(): number {
    return Number(this.get("chat_id"));
  }
  private get isOwner(): boolean {
    return this.get("owner") === "1";
  }
  /** Whether people other than the owner may use the whole bot, and not only the demo. */
  private get open(): boolean {
    return this.env.PUBLIC_OPEN === "true";
  }
  /** Calls to Sarvam made while this is set are counted against the guests' share of the day. */
  private markSpender(): void {
    this.env.GUEST = this.isOwner ? undefined : "1";
  }
  /** One more of something today for this chat; false once it is over the cap. */
  private underCap(key: string, cap: number): boolean {
    const today = ymd(localParts(Date.now(), this.homeTz));
    const [day, n] = (this.get(key) ?? "|0").split("|");
    const count = day === today ? Number(n) + 1 : 1;
    this.set(key, `${today}|${count}`);
    return count <= cap;
  }
  private get zones(): Zones {
    return { home: this.homeTz, theirs: this.theirTz };
  }
  /** Each person sets their own city once; the people they care about default to India. */
  private get homeTz(): string {
    // A guest is taken to be in India until they say otherwise; the owner's own city is the deployment's setting.
    return this.get("home_tz") ?? (this.isOwner ? this.env.HOME_TZ : "Asia/Kolkata");
  }
  private get theirTz(): string {
    return this.get("their_tz") ?? this.env.THEIR_TZ;
  }
  /** The language this person last spoke or wrote to Kalaji in. */
  private get lang(): string {
    // Until they have said something, the owner is answered in Kannada and a guest in English.
    return this.get("lang") ?? (this.isOwner ? "kn-IN" : "en-IN");
  }
  /**
   * The language a saved thing speaks in: the one it was said in. A language pinned with /language
   * wins, except for the demo, which is always in the language picked for it.
   */
  private langOf(t: { lang: string | null; demo: number }): string {
    if (this.get("lang_fixed") && !t.demo) return this.lang;
    return t.lang && LANGUAGES[t.lang] ? t.lang : this.lang;
  }
  private awaiting(): Awaiting {
    const raw = this.get("awaiting");
    return raw ? (JSON.parse(raw) as Awaiting) : null;
  }
  /**
   * The person a "/link" is waiting on, for half an hour. It is kept apart from `awaiting` so that
   * linking someone never throws away an open "How did it go?", nor the other way round.
   */
  private linking(): string | null {
    const raw = this.get("linking");
    if (!raw) return null;
    const l = JSON.parse(raw) as { person: string; at: number };
    return Date.now() - l.at < 30 * MIN ? l.person : null;
  }
  /** A row of a table keyed by a person's name, whatever the capitals. SQLite's lower() folds only ASCII, so Åsa is matched here. */
  private byPerson<T extends { person: string }>(table: "contacts" | "phones", person: string): T | null {
    const key = person.trim().toLowerCase();
    const all = this.rows<T>(`SELECT * FROM ${table}`);
    // "Mom" and "Amma" are one person: a link made under one word is found under the other.
    return all.find((r) => r.person.trim().toLowerCase() === key) ?? all.find((r) => sameKin(r.person, person)) ?? null;
  }
  /** Rows for the same person under another spelling of capitals are brought under this one, so there is never a twin. */
  private oneSpelling(table: "contacts" | "phones", person: string): void {
    const key = person.trim().toLowerCase();
    for (const r of this.rows<{ person: string }>(`SELECT person FROM ${table}`)) {
      if (r.person === person || r.person.trim().toLowerCase() !== key) continue;
      if (this.one(`SELECT 1 AS x FROM ${table} WHERE person = ?`, person)) this.sql.exec(`DELETE FROM ${table} WHERE person = ?`, r.person);
      else this.sql.exec(`UPDATE ${table} SET person = ? WHERE person = ?`, person, r.person);
    }
  }
  private say(html: string, buttons?: Button[][], replyTo?: number | null): Promise<number | null> {
    return sendText(this.env, this.chatId, html, { buttons, replyTo });
  }
  /**
   * A message with a button that opens someone's Telegram chat. Telegram refuses the whole message
   * when that person's privacy settings do not allow a tg://user button, so it is sent again without it.
   */
  private async sayWithChat(html: string, rows: Button[][] | undefined, voice?: Uint8Array): Promise<number | null> {
    const plain = rows?.filter((r) => !r.some((b) => b.url?.startsWith("tg://user")));
    const tries = rows && plain && plain.length < rows.length ? [rows, plain.length ? plain : undefined] : [rows];
    for (const buttons of tries) {
      const sent = voice ? await sendVoice(this.env, this.chatId, voice, { caption: html, buttons }) : await this.say(html, buttons);
      if (sent) return sent;
    }
    return null;
  }

  /**
   * Kalaji's own words, in the language the person speaks to it. Mayura translates each
   * sentence once and the result is kept, so the same button is never translated twice.
   */
  private async loc(english: string, lang = this.lang): Promise<string> {
    if (!english.trim() || lang === "en-IN" || !LANGUAGES[lang]) return english;
    const hit = this.one<{ out: string }>("SELECT out FROM tr WHERE lang = ? AND src = ?", lang, english);
    if (hit) return hit.out;
    let out = await toLanguage(this.env, english, lang).catch(() => "");
    // A one-word button now and then comes back as a whole sentence of apology. Something that
    // grew out of all proportion is not a translation, and English is the better answer.
    if (!out || out.length > Math.max(english.length * 4, english.length + 30)) return english;
    // A full stop added to a label that had none.
    if (!/[.!?]$/.test(english.trim())) out = out.replace(/[.।۔]+$/u, "").trim();
    // "Call me ನೀನು, not ನೀವು": Mayura translates, then the sentence is moved into the familiar register.
    if (this.get("tone") === "informal" && canSpeak(lang)) out = await makeInformal(this.env, out, lang);
    if ((this.one<{ n: number }>("SELECT COUNT(*) AS n FROM tr")?.n ?? 0) > 600) this.sql.exec("DELETE FROM tr");
    this.sql.exec("INSERT OR REPLACE INTO tr (lang, src, out) VALUES (?, ?, ?)", lang, english, out);
    return out;
  }
  /**
   * One of Kalaji's set phrases. Kannada is written by hand, the way it is spoken at home;
   * every other language is translated from the English.
   */
  private own(key: keyof typeof PHRASES, v: Record<string, string> = {}, lang = this.lang): Promise<string> {
    // A phrase with no Kannada of its own is translated like any other language.
    const phrase: { en: (v: Record<string, string>) => string; kn?: (v: Record<string, string>) => string } = PHRASES[key];
    if (lang === "kn-IN" && phrase.kn) return Promise.resolve(phrase.kn(v));
    return this.loc(phrase.en(v), lang);
  }
  /** A day and time in the user's language and on the user's clock: "ನಾಳೆ ಮಧ್ಯಾಹ್ನ 12:15". */
  private when(at: number | string, form: "sentence" | "label" = "label", lang = this.lang, tz = this.homeTz): string {
    return fmtWhen(at, { tz, lang, now: Date.now(), form });
  }
  /**
   * Kannada and English have sentences written around a date. In every other language the date
   * stands on its own line, so that no name, matter or date is ever sent through translation.
   */
  private hasSentences(lang = this.lang): boolean {
    return lang === "kn-IN" || lang === "en-IN";
  }
  /** "Okay, I'll remind you again tomorrow at 6 pm." */
  private async remindAgain(at: number, person = ""): Promise<string> {
    if (this.hasSentences()) return this.own(person ? "again" : "laterReply", { person, when: this.when(at, "sentence") });
    return `${await this.own("againAt")}\n⏰ ${person ? person + " · " : ""}${this.when(at)}`;
  }
  private locAll(english: string[], lang = this.lang): Promise<string[]> {
    return Promise.all(english.map((e) => this.loc(e, lang)));
  }

  // ---- entry points --------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/spend") {
      const today = new Date().toISOString().slice(0, 10);
      const [day, n] = (this.get("spend") ?? "|0").split("|");
      const count = day === today ? Number(n) + 1 : 1;
      this.set("spend", `${today}|${count}`);
      let ok = count <= Number(this.env.DAILY_GLOBAL_CAP || "4000");
      if (url.searchParams.get("guest")) {
        const [gDay, g] = (this.get("spend_guest") ?? "|0").split("|");
        const guests = gDay === today ? Number(g) + 1 : 1;
        this.set("spend_guest", `${today}|${guests}`);
        ok = ok && guests <= Number(this.env.DAILY_PUBLIC_CAP || "500");
      }
      return new Response(String(count), { status: ok ? 200 : 429 });
    }

    // Asked of the store named "global": one chat may own this copy of Kalaji, and the first to claim it keeps it.
    if (url.pathname === "/demo-start") {
      const today = new Date().toISOString().slice(0, 10);
      const [day, n] = (this.get("demos") ?? "|0").split("|");
      const count = day === today ? Number(n) + 1 : 1;
      this.set("demos", `${today}|${count}`);
      return new Response(String(count), { status: count <= Number(this.env.DAILY_DEMO_CAP || "150") ? 200 : 429 });
    }
    if (url.pathname === "/claim") {
      const chat = url.searchParams.get("chat") ?? "";
      const owner = this.get("owner_chat");
      if (!owner && chat) this.set("owner_chat", chat);
      return new Response(owner ?? chat, { status: !owner || owner === chat ? 200 : 403 });
    }

    if (url.pathname === "/update") {
      // At most 20 updates a minute from one chat; the rest are dropped.
      const nowMs = Date.now();
      this.recent = this.recent.filter((t) => t > nowMs - 60_000);
      if (this.recent.length >= 20) return new Response("slow down");
      this.recent.push(nowMs);
      // A chat that floods is ignored until its queue drains.
      if ((this.one<{ n: number }>("SELECT COUNT(*) AS n FROM inbox")?.n ?? 0) >= 15) return new Response("busy");
      const update = (await request.json()) as TgUpdate;
      const chat = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
      if (chat) this.set("chat_id", String(chat));
      // Telegram may deliver an update twice; the UNIQUE column drops the repeat.
      this.sql.exec("INSERT OR IGNORE INTO inbox (update_id, body) VALUES (?, ?)", update.update_id, JSON.stringify(update));
      await this.ctx.storage.setAlarm(Date.now());
      return new Response("ok");
    }

    return new Response("not found", { status: 404 });
  }

  async alarm(): Promise<void> {
    this.markSpender();
    // 1. Telegram updates, oldest first.
    for (const row of this.rows<{ id: number; body: string }>("SELECT id, body FROM inbox ORDER BY id LIMIT 20")) {
      // Delete first: an update that crashes the handler must not be retried forever.
      this.sql.exec("DELETE FROM inbox WHERE id = ?", row.id);
      try {
        await this.handleUpdate(JSON.parse(row.body) as TgUpdate);
      } catch (err) {
        console.log("update failed", String(err));
        if (this.chatId) await this.say(err instanceof OverBudget ? "Kalaji has reached its limit for today. Please try again tomorrow." : "Something went wrong on my side with that one. Nothing was saved. Please try again.");
      }
    }

    // What was promised earlier is sent whatever the guests' share of the day has come to:
    // from here on, calls count against the whole day's total only.
    this.env.GUEST = undefined;

    // 2. Check-ins that are due. Mark before sending, so a retried alarm cannot send twice.
    const now = Date.now();
    for (const c of this.rows<CheckinRow>("SELECT * FROM checkins WHERE status = 'pending' AND due_at <= ? ORDER BY due_at LIMIT 5", now)) {
      // The Message button opens WhatsApp directly, so Kalaji cannot see it being tapped.
      // It asks how it went a few hours on, whichever way the person got in touch.
      const demo = this.thread(c.thread_id)?.demo;
      // The note before a doctor's visit asks nothing back.
      if (c.label === "doctor") {
        this.sql.exec("UPDATE checkins SET status = 'done' WHERE id = ?", c.id);
        try {
          await this.sendDoctorNote(c);
        } catch (err) {
          console.log("doctor note failed", String(err));
        }
        continue;
      }
      // With no question to ask, there is nothing to report back on either.
      const hasAsk = Boolean(this.one("SELECT id FROM items WHERE thread_id = ? AND kind = 'ask' LIMIT 1", c.thread_id));
      this.sql.exec("UPDATE checkins SET status = 'sent', followup_at = ? WHERE id = ?", hasAsk ? now + (demo ? 1.5 * MIN : 180 * MIN) : null, c.id);
      try {
        await this.sendNudge(c);
      } catch (err) {
        console.log("nudge failed", String(err));
      }
    }

    // 2b. The Sunday digest.
    const digestAt = Number(this.get("digest_at") ?? 0);
    if (digestAt && digestAt <= now && this.isOwner) {
      this.set("digest_at", String(this.nextSunday(now)));
      try {
        await this.sendDigest();
      } catch (err) {
        console.log("digest failed", String(err));
      }
    }

    // 3. "How did it go?", sooner if they said they were calling.
    // One question at a time: a second one waits until the first has had twenty minutes.
    for (const c of this.rows<CheckinRow>("SELECT * FROM checkins WHERE status IN ('sent', 'acted') AND followup_at <= ? ORDER BY followup_at LIMIT 1", now)) {
      const open = this.awaiting();
      if (open?.kind === "outcome" && now - (open.at ?? 0) < 20 * MIN) {
        this.sql.exec("UPDATE checkins SET followup_at = ? WHERE status IN ('sent', 'acted') AND followup_at <= ?", (open.at ?? now) + 20 * MIN, now);
        break;
      }
      this.sql.exec("UPDATE checkins SET status = 'asked' WHERE id = ?", c.id);
      try {
        await this.askOutcome(c);
      } catch (err) {
        console.log("ask failed", String(err));
      }
    }

    await this.scheduleNext();
  }

  /** A Durable Object has one alarm. Point it at whatever comes first. */
  private async scheduleNext(): Promise<void> {
    if (this.one("SELECT id FROM inbox LIMIT 1")) {
      await this.ctx.storage.setAlarm(Date.now());
      return;
    }
    this.planDoctorNotes();
    const next = this.one<{ t: number | null }>(
      `SELECT MIN(t) AS t FROM (
         SELECT MIN(due_at) AS t FROM checkins WHERE status = 'pending'
         UNION ALL SELECT MIN(followup_at) FROM checkins WHERE status IN ('sent', 'acted'))`,
    )?.t;
    const digest = Number(this.get("digest_at") ?? 0);
    const at = Math.min(next ?? Infinity, digest || Infinity);
    if (Number.isFinite(at)) await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 1000));
    else await this.ctx.storage.deleteAlarm();
    void next;
  }

  // ---- Telegram updates ----------------------------------------------------

  private async handleUpdate(u: TgUpdate): Promise<void> {
    const m = u.message;
    // ".week" and "\week" are slips of the finger for "/week".
    // Numbers pasted from a contact card carry invisible direction marks; they are taken out before anything reads the text.
    const text = (m?.text ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().replace(/^[.\\](?=[a-z]+$)/i, "/");

    // A copy of Kalaji has one owner. Unless it is opened to guests or to the demo,
    // everyone else gets silence: no reply, no model call.
    if (!this.isOwner) {
      const code = text.startsWith("/start") ? (text.split(/\s+/)[1] ?? "") : "";
      if (code && this.env.SETUP_CODE && code === this.env.SETUP_CODE && (await this.claim())) return this.onStart(code);
      if (this.env.PUBLIC_DEMO !== "true" && !this.open) return;
    }
    this.markSpender();
    if (!this.isOwner && this.open) {
      // An open copy: a guest uses the whole bot, within a day's allowance of messages.
      if (!this.underCap("turns", Number(this.env.GUEST_TURN_CAP || "60"))) {
        if (!this.underCap("turns_told", 1)) return;
        return void (await this.say("That is all I can take from one person today. I run on one person's hackathon credits. Come back tomorrow."));
      }
      if (m && !u.callback_query) {
        // Said once, before a guest's first note: where they are taken to be, the day's limit, and what is kept.
        const welcome = async () => {
          this.set("welcomed", "1");
          await this.say(guestWelcome(this.env));
        };
        if (text === "/start") {
          this.set("welcomed", "1");
          return void (await this.say(help(false) + "\n\n" + guestTerms(this.env)));
        }
        if (!this.get("welcomed") && !text.startsWith("/")) await welcome();
      }
      if (m && text === "/start demo") return this.pickDemo("<b>ಕಾಳಜಿ · Kalaji</b>\n\nAfter a call home, send me a voice note about someone in the family. I'll tell you what to ask on the day, and ask you later how it went.\n\nOr see it first with an invented family, in your language:");
    } else if (!this.isOwner) {
      // Everyone else gets the demo with the invented family and nothing more: no memo is read,
      // no voice note is transcribed, and nothing about real people is stored.
      if (u.callback_query) {
        const { id, data, message } = u.callback_query;
        await answerCallback(this.env, id);
        if (!data || !message) return;
        if (data.startsWith("demo:")) return this.onButton(data, message);
        const c = this.one<CheckinRow>("SELECT * FROM checkins WHERE id = ?", Number(data.split(":")[1]));
        if (c && this.thread(c.thread_id)?.demo) await this.onButton(data, message);
        return;
      }
      if (!m) return;
      if (text.startsWith("/start") || text === "/demo") return this.pickDemo("<b>ಕಾಳಜಿ · Kalaji</b>\n\nTell me once about someone, and I'll remind you to ask how it went.\n\nOnly the demo is open at the moment, so your own voice notes won't be saved yet. It uses an invented family. See it in your language:");
      const waiting = this.awaiting();
      if (waiting?.kind === "outcome") return this.onOutcome(waiting, text || "🎤", m.message_id, false);
      return void (await this.say(DEMO_ONLY));
    }
    if (this.isOwner && !this.get("registered") && (await this.claim())) this.set("registered", "1");

    if (u.callback_query) {
      const { id, data, message } = u.callback_query;
      await answerCallback(this.env, id);
      if (data && message) await this.onButton(data, message);
      return;
    }
    if (!m) return;

    if (text.startsWith("/start")) return this.onStart(text.split(/\s+/)[1] ?? "");
    if (text === "/help") return void (await this.say(help(this.isOwner)));
    if (text === "/demo") return this.pickDemo("Pick a language for the demo:");
    if (text === "/threads") return this.onThreads();
    if (text === "/people") return this.onPeople();
    if (text === "/week") return void (await this.sendDigest(true));
    if (text === "/month") return this.sendMonth();
    if (text.startsWith("/brief")) return this.onBrief(text.replace(/^\/\w+\s*/, "").trim());
    if (text.startsWith("/city") || text.startsWith("/theircity")) return this.onCity(text);
    if (text.startsWith("/language")) return this.onLanguage(text.replace(/^\/\w+\s*/, "").trim());
    if (m.users_shared) return this.onContact(m.users_shared.users[0]);
    if (m.contact) return this.onPhone(m.contact.phone_number, m.contact.user_id ? { user_id: m.contact.user_id, first_name: m.contact.first_name } : undefined);
    // A number sent while a link is waiting is that person's number. A short figure is left to an open "How did it go?".
    if (this.linking() && looksLikePhone(text) && (this.awaiting()?.kind !== "outcome" || text.replace(/\D/g, "").length >= 7)) return this.onPhone(text);
    if (text.startsWith("/link") || text.startsWith("/unlink")) return this.onLink(text);
    if (text === "/forget") return void (await this.say("Delete everything I hold about your people? This cannot be undone.", [[{ text: "Yes, delete everything", callback_data: "forget" }, { text: "Keep it", callback_data: "noop" }]]));
    if (text.startsWith("/")) return void (await this.say(help(this.isOwner)));

    // A photo of a bill that someone at home sent you. Bills are the only thing read from a picture.
    const picture = m.photo?.length ? m.photo[m.photo.length - 1] : m.document?.mime_type?.startsWith("image/") ? m.document : undefined;
    if (picture) return this.onBillPhoto(picture, m.photo?.length ? "image/jpeg" : (m.document?.mime_type ?? ""), (m.caption ?? "").trim(), m.message_id);

    // A message passed on from someone else: forwarded inside Telegram, or an audio file shared from another app.
    const file = m.voice ?? m.audio ?? (m.document?.mime_type?.startsWith("audio/") ? { ...m.document, duration: 0 } : undefined);
    const passedOn = Boolean(m.forward_origin) || (!m.voice && Boolean(file));
    const sender = m.forward_origin?.sender_user?.first_name ?? m.forward_origin?.sender_user_name ?? "";
    const replyTo = m.reply_to_message?.message_id ?? null;

    let said = "";
    if (file) {
      if (!this.isOwner && (file.duration > 90 || (file.file_size ?? 0) > 2_000_000)) return void (await this.say("That one is longer than a minute and a half. Please send a shorter one.", undefined, m.message_id));
      if (file.duration > 300 || (file.file_size ?? 0) > 4_000_000) return void (await this.say("That one is longer than five minutes. Please send a shorter one.", undefined, m.message_id));
      if (!this.underDailyCap()) return void (await this.say("That is the limit for today. Try again tomorrow."));
      await typing(this.env, this.chatId);
      const heard = await transcribe(this.env, await downloadFile(this.env, file.file_id), this.knownPeople());
      if (heard.lang && !passedOn && !this.get("lang_fixed")) this.set("lang", heard.lang);
      if (!heard.text) return void (await this.say("I couldn't hear any words in that. Could you try once more?", undefined, m.message_id));
      said = heard.english ? `${heard.text}\n[The same in English: ${heard.english}]` : heard.text;
    } else if (text) {
      if (text.length > 1500) return void (await this.say("That's too long for me. A few sentences is plenty."));
      if (!this.underDailyCap()) return void (await this.say("That is the limit for today. Try again tomorrow."));
      // Reply in the language they wrote in. Plain Latin letters are taken as English unless the detector says otherwise.
      if (!passedOn && text.length >= 8 && !this.get("lang_fixed")) {
        // The detector cannot name Kashmiri, Nepali, Konkani and the like. Text in the script of the language already in use is left alone.
        const keep = !canSpeak(this.lang) && hasOwnScript(text) && inScriptOf(text, this.lang);
        const lang = keep ? this.lang : await detectLanguage(this.env, text).catch(() => null);
        if (lang && LANGUAGES[lang]) this.set("lang", lang);
        else if (!/[^\x00-\x7f]/.test(text)) this.set("lang", "en-IN");
      }
      said = text;
    } else return;

    if (passedOn) {
      const who = (m.caption ?? "").trim().slice(0, 60) || sender;
      if (who) return this.onMemo(passedNote(who) + said, m.message_id, Boolean(file));
      this.set("awaiting", JSON.stringify({ kind: "from", text: said, msg: m.message_id }));
      return void (await this.say(`<blockquote expandable>${esc(said)}</blockquote>\n${esc(await this.own("whoSent"))}`, undefined, m.message_id));
    }
    return this.onWords(said, m.message_id, Boolean(file), replyTo);
  }

  /** Ask the shared store whether this chat may own the bot. The first chat to claim it keeps it. */
  private async claim(): Promise<boolean> {
    try {
      const res = await this.env.CHAT.get(this.env.CHAT.idFromName("global")).fetch(`https://chat/claim?chat=${this.chatId}`);
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * A photo of a bill or a payment notice. Sarvam Document AI reads the words on it, and from those come what
   * is to be paid, how much and by when. It is said aloud, saved as a payment, and asked about before it is due.
   * The caption says whose it is; without one, Kalaji asks. The picture itself is never kept.
   */
  private async onBillPhoto(picture: { file_id: string; file_size?: number }, mime: string, caption: string, msgId: number): Promise<void> {
    if ((mime !== "image/jpeg" && mime !== "image/png") || (picture.file_size ?? 0) > 5_000_000) return void (await this.say(esc(await this.own("asPhoto")), undefined, msgId));
    if (!this.underDailyCap()) return void (await this.say("That is the limit for today. Try again tomorrow."));
    await typing(this.env, this.chatId);
    let words = "";
    try {
      words = await readPhoto(this.env, await downloadFile(this.env, picture.file_id), mime);
    } catch (err) {
      if (err instanceof OverBudget) throw err;
      console.log("photo failed", String(err));
    }
    if (!words) return void (await this.say(esc(await this.own("cantRead")), undefined, msgId));
    const paper = await readPaper(this.env, words, caption, Date.now(), this.theirTz).catch((err) => {
      if (err instanceof OverBudget) throw err;
      return null;
    });
    // A printed prescription or a pharmacy bill: each medicine and how long it lasts.
    if (paper && !paper.bill && paper.medicines.length) {
      if (!paper.person) {
        this.set("awaiting", JSON.stringify({ kind: "meds", meds: paper.medicines, dated: paper.dated, msg: msgId }));
        return void (await this.say(esc(await this.own("whoseMeds")), undefined, msgId));
      }
      return this.keepMedicines(this.whoIs(paper.person), paper.medicines, paper.dated, msgId);
    }
    const bill = paper?.bill ?? null;
    if (!bill) return void (await this.say(esc(await this.own("notBill")), undefined, msgId));
    if (!bill.due) return void (await this.say(esc(await this.own("billNoDay", { title: bill.title })), undefined, msgId));
    if (!bill.person) {
      this.set("awaiting", JSON.stringify({ kind: "bill", bill, msg: msgId }));
      return void (await this.say(esc(await this.own("whoseBill", { title: bill.title })), undefined, msgId));
    }
    return this.keepBill(bill, this.whoIs(bill.person), msgId);
  }

  /**
   * Medicines from a printed prescription or a pharmacy bill. Each one is said back with the day it lasts until,
   * counted from the date on the paper, and saved to be asked about three days before it runs out.
   * One with no dose printed is listed and left: nothing is guessed.
   */
  private async keepMedicines(person: string, meds: Medicine[], dated: string, msgId: number): Promise<void> {
    const today = ymd(localParts(Date.now(), this.theirTz));
    // A paper from weeks ago is counted from its own date; one with no date, or an odd one, from today.
    const from = dated && dated <= today && dated >= addDays(today, -90) ? dated : today;
    const [title, noDose, over] = await Promise.all([this.own("medsTitle", { person }), this.own("medNoDose"), this.own("medOver")]);
    const lines: string[] = [];
    const spoken: string[] = [`${title}.`];
    const list: Followup[] = [];
    for (const m of meds) {
      const out = m.days ? addDays(from, m.days) : "";
      if (!out) lines.push(`• <b>${esc(m.name)}</b>: ${esc(noDose)}`);
      else if (out <= today) lines.push(`• <b>${esc(m.name)}</b>: ${esc(over)}`);
      else {
        const until = await this.own("medUntil", { day: this.when(out, "label", this.lang, this.theirTz) });
        lines.push(`• <b>${esc(m.name)}</b>: ${esc(until)}`);
        spoken.push(`${m.name}: ${until}.`);
        list.push({
          person, relation: "family", title: m.name, event_date: out, date_phrase: "", ask: [`Have you got more ${m.name}?`], tell: [],
          evidence: "", call_time: "", call_zone: "mine", repeat: "none", title_own: "", event_time: "", ask_own: "", kind: "stock",
        });
      }
    }
    await this.aloud(spoken.length > 1 ? spoken.join(" ") : "", `💊 <b>${esc(title)}</b>\n${lines.join("\n")}`, undefined, msgId);
    if (list.length) await this.keepAll(list, [], msgId);
  }

  /** A message with its words spoken above it, when the language has a voice; the words alone otherwise. */
  private async aloud(spoken: string, words: string, buttons?: Button[][], replyTo?: number | null): Promise<void> {
    if (spoken && words.length < 1000 && canSpeak(this.lang)) {
      try {
        if (await sendVoice(this.env, this.chatId, await speak(this.env, spoken.slice(0, 600), this.lang), { caption: words, buttons })) return;
      } catch (err) {
        console.log("voice failed", String(err));
      }
    }
    await this.say(words, buttons, replyTo ?? undefined);
  }

  private async keepBill(bill: Bill, person: string, msgId: number): Promise<void> {
    const day = this.when(bill.due, "label", this.lang, this.theirTz);
    const said = await this.own(bill.amount ? "billIs" : "billIsNoSum", { person, title: bill.title, amount: bill.amount, day });
    // Read out first, so someone who cannot make out the print hears what the paper says.
    let spoke = false;
    if (canSpeak(this.lang)) {
      try {
        // The voice says "1,840 rupees", which is how it is said; the message keeps the sign.
        spoke = Boolean(await sendVoice(this.env, this.chatId, await speak(this.env, said.replace(/₹\s?(\d[\d,]*(?:\.\d+)?)/, "$1 rupees"), this.lang), { caption: `📄 ${esc(said)}` }));
      } catch (err) {
        console.log("voice failed", String(err));
      }
    }
    if (!spoke) await this.say(`📄 ${esc(said)}`, undefined, msgId);
    await this.keep({
      person, relation: "family", title: bill.title, event_date: bill.due, date_phrase: "", ask: [`Has the ${bill.title} been paid?`], tell: [],
      evidence: "", call_time: "", call_zone: "mine", repeat: "none", title_own: "", event_time: "", ask_own: "", kind: "pay",
    }, msgId, "");
    // The amount is kept with the matter, and said back before a call.
    const t = this.one<ThreadRow>("SELECT * FROM threads WHERE demo = 0 ORDER BY id DESC LIMIT 1");
    if (t && bill.amount) this.note(t, `${bill.title}: ${bill.amount}`);
  }

  private underDailyCap(): boolean {
    return this.underCap("memo_count", this.isOwner ? Number(this.env.DAILY_MEMO_CAP || "30") : Number(this.env.GUEST_MEMO_CAP || "8"));
  }

  private async onStart(code: string): Promise<void> {
    if (code && this.env.SETUP_CODE && code === this.env.SETUP_CODE && !this.isOwner) {
      this.set("owner", "1");
      this.set("registered", "1");
      await this.say(
        "<b>ಕಾಳಜಿ · Kalaji</b> is yours. 🙏\n\n" +
          "Send a voice note about someone, in any language. I'll remind you to ask how it went.\n\n" +
          "Set your city first: <code>/city Stockholm</code>",
      );
      return;
    }
    if (code === "demo") return this.pickDemo("Pick a language for the demo:");
    return void (await this.say(help(this.isOwner)));
  }

  private async pickDemo(lead: string): Promise<void> {
    await this.say(lead, demoKeys(false));
  }

  // ---- a memo, a correction, or a report -----------------------------------

  private async onWords(said: string, msgId: number, wasVoice: boolean, replyTo: number | null = null): Promise<void> {
    const waiting = this.awaiting();

    // "Amma" in answer to "Who sent you this?"
    if (waiting?.kind === "from") {
      this.set("awaiting", null);
      return this.onMemo(passedNote(said.trim().slice(0, 60)) + waiting.text, waiting.msg, false);
    }

    // "Ajji" in answer to "Whose medicines are these?"
    if (waiting?.kind === "meds") {
      this.set("awaiting", null);
      const name = said.trim().replace(/[.!?।]+$/, "");
      if (name && name.length <= 30 && name.split(/\s+/).length <= 3) return this.keepMedicines(this.whoIs(name), waiting.meds, waiting.dated, waiting.msg);
    }

    // "Appa" in answer to "Whose bill is this?"
    if (waiting?.kind === "bill") {
      this.set("awaiting", null);
      const name = said.trim().replace(/[.!?।]+$/, "");
      if (name && name.length <= 30 && name.split(/\s+/).length <= 3) return this.keepBill(waiting.bill, this.whoIs(name), waiting.msg);
    }

    // A name in answer to "What's your friend's name?". Anything longer is taken as a new message.
    if (waiting?.kind === "name") {
      this.set("awaiting", null);
      const name = said.trim().replace(/[.!?।]+$/, "");
      if (name && name.length <= 30 && name.split(/\s+/).length <= 3) {
        const latin = /[^\x00-\x7f]/.test(name) ? (await reviseFollowup(this.env, { person: "friend", relation: "friend", title: "", event_date: "", date_phrase: "", ask: [], tell: [], evidence: "", call_time: "", call_zone: "mine", repeat: "none" }, `Their name is ${name}`, Date.now(), this.theirTz).catch(() => null))?.followup.person ?? name : name;
        this.sql.exec("UPDATE threads SET person = ? WHERE id = ?", latin.slice(0, 40), waiting.thread);
        return void (await this.say(esc(await this.own("gotName", { person: latin }))));
      }
    }

    // A reply to a reminder such as "tomorrow evening" moves that reminder.
    if (replyTo) {
      const c = this.one<CheckinRow>("SELECT * FROM checkins WHERE card_msg = ? AND status = 'sent'", replyTo);
      if (c && (await this.postpone(c, said))) return;
    }

    // "How did it go?" claims the next message only while it is fresh, and only a short one:
    // a long note about several people is a new memo, whatever was asked before it.
    if (waiting?.kind === "outcome") {
      const fresh = Date.now() - (waiting.at ?? 0) < 6 * 60 * MIN;
      if (fresh && said.length <= 280) return this.onOutcome(waiting, said, msgId, wasVoice);
      this.set("awaiting", null);
    }
    if (waiting?.kind === "fix") {
      this.set("awaiting", null);
      const old = this.thread(waiting.thread);
      if (old && old.status === "open") return void (await this.revise(old, said, true));
    }

    // "Calling Amma now": a briefing, not a memo. Only short messages are checked.
    if (said.length < 90) {
      const person = await aboutToCall(this.env, said);
      if (person) {
        const who = this.whoIs(person);
        this.set("about", JSON.stringify({ person: who, at: Date.now() }));
        if (this.hasAnythingOn(who)) return this.onBrief(who);
        // Nothing is saved about them yet, so there is no briefing to give. It may still be something
        // to keep ("I need to call Amma about her appointment"), and if it is not, they are told so.
        return this.onMemo(said, msgId, wasVoice, who);
      }
    }
    return this.onMemo(said, msgId, wasVoice);
  }

  /** What Kalaji may say about itself when asked, and nothing beyond it. */
  private helpFacts(): string {
    const linked = [...new Set(this.rows<{ person: string }>("SELECT person FROM contacts UNION SELECT person FROM phones").map((r) => r.person))];
    return [
      "A call button: Kalaji cannot place a call itself. '/link Amma' lets you pick Amma from your Telegram contacts, and '/link Amma +91 98765 43210' gives her WhatsApp number. After that, reminders and briefings about Amma carry a button that opens your chat with her; the call button is at the top of that chat.",
      `People linked so far: ${linked.length ? linked.join(", ") : "nobody yet"}.`,
      "Changing something saved: tap Change under it and say what to change, for example 'at 6 pm', 'tomorrow evening', 'in ten minutes', or a different question. Undo removes it.",
      "When reminders come: on the day of the event, at lunch time on weekdays and mid-morning at weekends on your own clock, when it is daytime for the other person. If you say a time or a part of the day ('remind me in the evening', 'in ten minutes'), that is used instead.",
      "Before a call: send 'calling Amma' to get what to ask and what she said last time.",
      "Commands: /people shows everyone being kept track of, /threads shows what is still open, /week shows this week, /brief Amma is the same as 'calling Amma', /link Amma and /unlink Amma add and remove the button to reach her, /city sets where you are, /theircity sets where your people are, /language pins a language and '/language auto' follows you again, /demo runs a demo with an invented family, /forget deletes everything, /help lists all of this.",
      "Good news and ordinary things: something that goes on in a person's life, like a new garden or a new job, gets one question about a week later. 'Amma is fine' is only noted.",
      "Who told you: if you say 'Akka said Appa skipped his check-up', it is kept under Appa and the question for Appa does not mention Akka.",
      "After you answer how it went: if the answer starts something new, like new tablets, there is one question about that a week later, and no more.",
      "/week: what you heard this week, what is coming up, the one thing to ask about first, and who has gone quiet with the last thing you heard." + (this.isOwner ? " It also comes by itself on Sunday at 10 in the morning." : ""),
      "Putting a reminder off: tap Later, or reply to it with when, for example 'tomorrow evening'.",
      "Calls: Kalaji cannot make, join or record a call, and it never contacts your family.",
      "Bills and premiums: say when one is due ('Appa's electricity bill is due on the 5th of every month'), or send a photo of the bill with a caption saying whose it is. Kalaji says what it is, how much and by when, reminds you three days before and again on the day, and keeps asking until you say it is paid. From a photo it reads bills and payment notices only, and the photo is not kept.",
      "A photo of a printed prescription or a pharmacy bill: Kalaji lists each medicine with the day it lasts until, counted from the date and dose printed on it, and reminds you three days before each one runs out. A medicine with no dose printed is listed and not counted. It never advises on a dose.",
      "Someone else is taking care of it: say who ('Akka said she will pay Appa's premium', 'Chikkappa is taking Ajji to the eye hospital on Friday'). The matter stays under Appa or Ajji, and the question Kalaji gives you is for Akka or Chikkappa.",
      "/month: what falls due at home from today to the end of the month, by person: bills, premiums, tablets running out, appointments. On the first Sunday of a month it is part of the weekly summary.",
      "Before a doctor's visit: the day before, if you noted anything about that person's health in the last four weeks, Kalaji lists up to three of those notes as worth telling the doctor. With nothing noted, it sends nothing.",
      "Medicine running out: say how many are left and how often they are taken ('Ajji has ten BP tablets left, one every night'). Kalaji counts the days and reminds you three days before they run out. It does not remind anyone to take a dose.",
      "Long voice notes: up to five minutes for the owner of the bot, a minute and a half for a guest.",
      "What is kept: the text of what you say, never the audio.",
    ].join("\n");
  }

  /** "Mom" is Amma if Amma is the only mother Kalaji has heard of. Otherwise the name stays as it was said. */
  private whoIs(said: string): string {
    const known = this.knownPeople();
    const key = said.trim().toLowerCase();
    const exact = known.find((k) => k.toLowerCase() === key);
    if (exact) return exact;
    const kin = known.filter((k) => sameKin(k, said));
    return kin.length === 1 ? kin[0] : said.trim();
  }

  private hasAnythingOn(person: string): boolean {
    const key = person.trim().toLowerCase();
    return this.threadsFor(person).length > 0 || this.rows<{ person: string }>("SELECT DISTINCT person FROM notes").some((n) => n.person.toLowerCase() === key || n.person.toLowerCase().includes(key) || key.includes(n.person.toLowerCase()) || sameKin(n.person, key));
  }

  /**
   * "Remind me to ask about her appointment", a few minutes after speaking of Amma, is about Amma.
   * Only a short message that names nobody Kalaji knows is read that way.
   */
  private spokenOf(said: string): string | null {
    const about = JSON.parse(this.get("about") ?? "null") as { person: string; at: number } | null;
    if (!about || Date.now() - about.at > 10 * MIN || said.length > 200) return null;
    if (!/\b(her|him|she|he|his|hers|them|their)\b/i.test(said)) return null;
    const words = said.toLowerCase();
    if (this.knownPeople().some((k) => words.includes(k.toLowerCase()))) return null;
    return about.person;
  }

  /** Apply a spoken or typed correction to something just saved, and say what it is now. */
  private async revise(t: ThreadRow, correction: string, asked: boolean): Promise<boolean> {
    await typing(this.env, this.chatId);
    const due = this.one<{ due_at: number }>("SELECT due_at FROM checkins WHERE thread_id = ? AND status = 'pending' AND label != 'doctor' ORDER BY due_at LIMIT 1", t.id);
    const { followup, tone, isCorrection, changed } = await reviseFollowup(this.env, this.asFollowup(t), correction, Date.now(), this.theirTz, this.homeTz, due && due.due_at > Date.now() ? due.due_at : null);
    // Unless they tapped Change, a remark that changes nothing is left alone.
    if (!asked && (!isCorrection || !changed)) return false;
    if (tone && tone !== (this.get("tone") ?? "")) {
      this.set("tone", tone);
      this.sql.exec("DELETE FROM tr");
    }
    // A change to the name or the question leaves the reminder where it was.
    if (!followup.remind_in && due && due.due_at > Date.now() && followup.event_date === (t.event_date ?? "")) followup.remind_in = Math.max(1, Math.round((due.due_at - Date.now()) / 1000));
    this.dropThread(t.id);
    this.reuseId = t.id;
    await this.keep(followup, t.memo_msg, "");
    this.reuseId = null;
    await this.scheduleNext();
    return true;
  }

  private async postpone(c: CheckinRow, said: string): Promise<boolean> {
    const now = Date.now();
    const p = localParts(now, this.homeTz);
    const when = await postponeTo(this.env, said, `${ymd(p)} ${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`, calendarLines(now, this.homeTz));
    const d = when ? parseYmd(when.date) : null;
    if (!when || !d) return false;
    const [h, min] = when.time.split(":").map(Number);
    const at = zonedToUtc(d.y, d.m, d.d, h, min, this.homeTz);
    if (at < now + 5 * MIN || at > now + 30 * 24 * 60 * MIN) return false;
    this.sql.exec("UPDATE checkins SET status = 'pending', due_at = ?, followup_at = NULL WHERE id = ?", at, c.id);
    if (c.card_msg) await clearButtons(this.env, this.chatId, c.card_msg);
    await this.say(esc(await this.remindAgain(at)));
    await this.scheduleNext();
    return true;
  }

  private async onMemo(transcript: string, memoMsg: number, showTranscript: boolean, calling: string | null = null): Promise<void> {
    // A voice note is answered in two steps: first what was heard, so a mishearing is seen at once,
    // then what will be done about it.
    if (showTranscript) await this.say(`🎙 <i>${esc(await this.own("heard"))}</i>\n<blockquote expandable>${esc(transcript.replace(/^\[[^\]]*\]\n/, "").replace(/\n\[The same in English: ([^\]]*)\]$/, "\n\n$1"))}</blockquote>`, undefined, memoMsg);
    await typing(this.env, this.chatId);
    const now = Date.now();
    // The names Kalaji already has go along, so the same person keeps one spelling from memo to memo.
    const about = this.spokenOf(transcript);
    // What is already saved goes along, so "it was moved to Tuesday" changes that entry and does not add a second one.
    const saved = this.rows<ThreadRow>("SELECT * FROM threads WHERE demo = 0 AND status = 'open' ORDER BY id DESC LIMIT 15").map((t) => ({ id: t.id, person: t.person, title: t.title, date: t.event_date ?? "" }));
    const { followups: found, news, cancelled } = await readMemo(this.env, about ? `[This is about ${about}.]\n${transcript}` : transcript, now, this.theirTz, this.knownPeople(), saved);
    // Something the memo says will not happen is taken off, and said so.
    for (const id of cancelled) {
      const gone = this.thread(id);
      if (!gone) continue;
      this.dropThread(id);
      await this.say(esc(await this.own("removedOne", { person: gone.person, title: await this.titleOf(gone) })), undefined, memoMsg);
    }
    if (cancelled.length && found.length === 0 && news.length === 0) return void (await this.scheduleNext());
    if (found.length === 1 && news.length === 0) this.set("about", JSON.stringify({ person: found[0].person, at: now }));

    // "Where's the call button?" is a question about Kalaji itself. It gets an answer, and it is asked
    // before anything else: a question typed just after a note must never be taken as a correction to that note.
    const asksKalaji = found.length === 0 && news.length === 0 && !showTranscript && !calling && ASKING.test(transcript.trim()) && transcript.length <= 160;
    if (asksKalaji) {
      const answer = await answerQuestion(this.env, transcript, this.helpFacts()).catch(() => null);
      if (answer) return void (await this.say(esc(answer), undefined, memoMsg));
    }

    // Nothing new in it, and something was saved a moment ago: they are correcting that.
    if (found.length === 0 && news.length === 0) {
      const recent = this.one<ThreadRow>("SELECT * FROM threads WHERE demo = 0 AND status = 'open' AND created_at > ? ORDER BY id DESC LIMIT 1", now - 15 * MIN);
      if (recent && transcript.trim().split(/\s+/).length >= 2 && (await this.revise(recent, transcript, false))) return;
    }

    // Prism decides what is worth carrying. If it is unavailable, keep the entry.
    // Something with a day ahead of it, or that comes round every year, is open by definition and is not put to the vote.
    const scores = await Promise.all(found.map((f) => (parseYmd(f.event_date) || (f.repeat ?? "none") !== "none" ? Promise.resolve(null) : worthCheckingIn(this.env, transcript, f))));
    const kept = found.filter((_, i) => scores[i] === null || scores[i]! >= KEEP_ABOVE);

    const heard = "";
    // "I need to call Amma", with nothing saved about her: say so, with the button to reach her if she is linked.
    if (kept.length === 0 && news.length === 0 && calling) return void (await this.say(esc(await this.own("nothingAbout", { person: calling })), await this.chatButton(calling), memoMsg));
    if (kept.length === 0 && news.length === 0) return void (await this.say(heard + esc(await this.own("nothing")), undefined, memoMsg));

    // Saved straight away, one short message each, with Undo and Change under it.
    // What was heard is shown only when nothing came of it; otherwise the saved lines say it all.
    // "Thatha is fine" needs no reminder, but it is kept as a note and said back before the next call.
    for (const n of news) this.sql.exec("INSERT INTO notes (thread_id, person, text, at) VALUES (0, ?, ?, ?)", n.person, n.told_by ? `${n.text} (${n.told_by})` : n.text, now);
    // An entry that takes the place of an earlier one: the earlier one goes, with its reminders.
    let moved = "";
    for (const f of kept) {
      const old = f.replaces ? this.thread(f.replaces) : null;
      if (!old) continue;
      if (kept.length === 1 && old.event_date && old.event_date !== f.event_date) moved = `${esc(await this.own("movedFrom", { when: this.when(old.event_date, "label", this.lang, this.theirTz) }))}\n`;
      this.dropThread(old.id);
    }
    if (moved && kept.length === 1 && news.length === 0) {
      await this.keep(kept[0], memoMsg, moved);
      return void (await this.scheduleNext());
    }
    // Good and everyday news that goes on (a garden, a new job) gets one question a week later.
    // At most two a note, and never for someone this note already has a reminder for.
    const plain: News[] = [];
    for (const n of news) {
      const taken = kept.some((f) => f.person.toLowerCase() === n.person.toLowerCase()) || kept.filter((f) => f.gentle).length >= 2;
      const later = taken ? null : await askLater(this.env, n.person, n.text);
      if (!later) {
        plain.push(n);
        continue;
      }
      const relation = this.one<{ relation: Followup["relation"] }>("SELECT relation FROM threads WHERE person = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1", n.person)?.relation ?? "family";
      kept.push({
        person: n.person, relation, title: later.title, event_date: "", date_phrase: "", ask: [later.ask], tell: [],
        evidence: n.text, call_time: "", call_zone: "mine", repeat: "none", title_own: "", event_time: "", ask_own: "", gentle: true,
      });
    }
    await this.keepAll(kept, plain, memoMsg);
    await this.scheduleNext();
  }

  /** Save one follow-up and say so in a sentence. */
  /** Several things from one memo are confirmed in a single message: one line each, a row of buttons each. */
  private async keepAll(list: Followup[], news: News[], memoMsg: number | null): Promise<void> {
    const now = Date.now();
    if (list.length === 1 && news.length === 0) return this.keep(list[0], memoMsg, "");
    const lines: string[] = [];
    const buttons: Button[][] = [];
    let nameless: { id: number; person: string } | null = null;
    const ids: number[] = [];
    for (const f of list) {
      const plan = this.plan(f, now, Boolean(f.gentle));
      const id = this.saveThread(f, memoMsg, plan, now, false);
      ids.push(id);
      const title = await this.titleOf({ title: f.title, title_own: f.title_own });
      lines.push(`• <b>${esc(f.person)}</b>: ${esc(title)} · ${esc(this.when(plan[0].dueAt))}${(f.repeat ?? "none") !== "none" ? " 🔁" : ""}`);
      buttons.push([{ text: `↩ ${f.person}`, callback_data: `undo:${id}:m` }, { text: `✎ ${f.person}`, callback_data: `edit:${id}:m` }]);
      if (!nameless && NAMELESS.test(f.person.trim())) nameless = { id, person: f.person };
    }
    // Three or more things would mean a wall of buttons. Two buttons stand for all of them, and
    // tapping one asks which. Button data is short, so at most eight ids go in.
    const all = ids.slice(0, 8).join(",");
    if (ids.length >= 3) buttons.splice(0, buttons.length, ...(await this.manyButtons(all)).slice(0, 1));
    if (ids.length) buttons.push([{ text: `📅 ${await this.own("calendar")}`, callback_data: `cal:${all}` }]);
    const parts: string[] = [];
    if (lines.length) parts.push(`${esc(await this.own("savedMany"))}\n${lines.join("\n")}`);
    if (news.length) parts.push(`📝 ${esc(await this.own("jotted"))}\n${news.map((n) => `• <b>${esc(n.person)}</b>: ${esc(n.text)}${n.told_by ? ` (${esc(n.told_by)})` : ""}`).join("\n")}`);
    await this.say(parts.join("\n\n"), buttons.length ? buttons : undefined, memoMsg);
    if (nameless) {
      this.set("awaiting", JSON.stringify({ kind: "name", thread: nameless.id }));
      await this.say(esc(await this.own("whoIsIt", { person: nameless.person.toLowerCase() })));
    }
  }

  /** The two rows under a message that confirms several things: Undo and Change for any of them, and the calendar. */
  private async manyButtons(ids: string): Promise<Button[][]> {
    const [undo, change, calendar] = await Promise.all([this.own("undo"), this.own("change"), this.own("calendar")]);
    return [[{ text: `↩ ${undo}`, callback_data: `pick:undo:${ids}` }, { text: `✎ ${change}`, callback_data: `pick:edit:${ids}` }], [{ text: `📅 ${calendar}`, callback_data: `cal:${ids}` }]];
  }

  private async keep(f: Followup, memoMsg: number | null, lead: string): Promise<void> {
    const now = Date.now();
    const plan = this.plan(f, now, Boolean(f.gentle));
    const id = this.saveThread(f, memoMsg, plan, now, false);
    const date = parseYmd(f.event_date) ? f.event_date : null;
    const title = await this.titleOf({ title: f.title, title_own: f.title_own });
    const lines = this.hasSentences()
      ? [esc(await this.own(plan.length > 1 && !f.kind ? "savedMore" : "saved", { person: f.person, title, when: this.when(plan[0].dueAt, "sentence") }))]
      : [esc(await this.own("savedMany")), `• <b>${esc(f.person)}</b>: ${esc(title)} · ${esc(this.when(plan[0].dueAt))}`];
    if (f.told_by && f.told_by !== f.handled_by) lines.push(`↪ ${esc(await this.own("via", { who: f.told_by }))}`);
    if (f.handled_by) lines.push(`🤝 ${esc(await this.own("handlerNote", { who: f.handled_by }))}`);
    if (f.kind && date) lines.push(`⏳ ${esc(await this.own(f.kind === "pay" ? "payNote" : "stockNote", { day: this.when(date, "label", this.lang, this.theirTz) }))}`);
    if (date && f.date_phrase && weekdayContradicts(f.date_phrase, date)) lines.push(`⚠️ “${esc(f.date_phrase)}” → ${esc(this.when(date, "label", this.lang, this.theirTz))}?`);
    if ((f.repeat ?? "none") !== "none") lines.push(`🔁 ${esc(await this.own(f.repeat === "yearly" ? "everyYear" : f.repeat === "monthly" ? "everyMonth" : "everyWeek"))}`);
    const [undo, change] = await Promise.all([this.own("undo"), this.own("change")]);
    await this.say(lead + lines.join("\n"), [[{ text: `↩ ${undo}`, callback_data: `undo:${id}` }, { text: `✎ ${change}`, callback_data: `edit:${id}` }], [{ text: `📅 ${await this.own("calendar")}`, callback_data: `cal:${id}` }]], memoMsg);

    // "My friend has an interview": saved, but a name makes every later message read better.
    if (NAMELESS.test(f.person.trim())) {
      this.set("awaiting", JSON.stringify({ kind: "name", thread: id }));
      await this.say(esc(await this.own("whoIsIt", { person: f.person.toLowerCase() })));
    }
  }

  private asFollowup(t: ThreadRow): Followup {
    const items = this.rows<{ kind: string; text: string }>("SELECT kind, text FROM items WHERE thread_id = ? ORDER BY id", t.id);
    return {
      person: t.person, relation: t.relation, title: t.title, event_date: t.event_date ?? "", date_phrase: "",
      ask: items.filter((i) => i.kind === "ask").map((i) => i.text), tell: items.filter((i) => i.kind === "tell").map((i) => i.text),
      evidence: "", call_time: t.call_time ?? "", call_zone: t.call_zone === "theirs" ? "theirs" : "mine", repeat: (t.repeat as Followup["repeat"]) ?? "none", title_own: t.title_own ?? "", event_time: t.event_time ?? "",
      ask_own: items.find((i) => i.kind === "ask_own")?.text ?? "", kind: kindOf(t), handled_by: t.handler ?? undefined,
    };
  }

  private dropThread(id: number): void {
    for (const table of ["items", "checkins", "notes"]) this.sql.exec(`DELETE FROM ${table} WHERE thread_id = ?`, id);
    this.sql.exec("DELETE FROM threads WHERE id = ?", id);
  }

  private plan(f: Followup, now: number, once: boolean): PlannedCheckin[] {
    // A good or everyday thing has no day of its own: one question, a week from now, at the usual hour.
    if (f.gentle) {
      const at = slotFor(addDays(ymd(localParts(now, this.theirTz)), 7), this.zones);
      if (at) return [{ dueAt: at, label: "next call" }];
    }
    const date = parseYmd(f.event_date) ? f.event_date : null;
    // A payment, or tablets running out, is asked about while there is still time to act: three days before,
    // or tomorrow if the day is closer than that. A payment is asked about once more on the day it is due.
    if (f.kind && date && !f.remind_in && !f.call_date && !f.call_time) {
      const today = ymd(localParts(now, this.homeTz));
      const early = addDays(date, -3) > today ? addDays(date, -3) : addDays(today, 1);
      const first = slotFor(early, this.zones);
      if (f.kind === "stock" || early >= date) return [{ dueAt: first, label: "next call" }];
      return [{ dueAt: first, label: "next call" }, { dueAt: slotFor(date, this.zones), label: "the day itself" }];
    }
    // "Remind me in ten minutes": that moment, whatever else the plan holds.
    let remindAt = f.remind_in ? now + f.remind_in * 1000 : null;
    // A day of its own for the call ("the test is on Thursday, remind me tomorrow evening") is a moment asked for
    // as well: at the hour they said, or at that day's usual hour if they gave none.
    const callDay = f.call_date && parseYmd(f.call_date) && f.call_date !== date ? f.call_date : null;
    if (!remindAt && callDay) {
      const at = f.call_time ? this.callPlan(f, callDay, now) : slotFor(callDay, this.zones);
      if (at && at > now) remindAt = at;
    }
    if (remindAt && f.ask.length === 0) return [{ dueAt: Math.max(remindAt, now + 10_000), label: date ? "the day itself" : "next call" }];
    // Something the speaker has to do themselves ("email them at 8", "talk to Anna at 3") has no question
    // to ask afterwards. Its time is on the speaker's own clock, and one reminder at that time is all it needs.
    if (f.ask.length === 0 && (f.call_time || f.event_time)) {
      const at = this.callPlan({ ...f, call_time: f.call_time || f.event_time || "", call_zone: f.call_time ? f.call_zone : "mine" }, date, now);
      if (at && at > now + 2 * MIN) return [{ dueAt: at, label: date ? "the day itself" : "next call" }];
    }
    const d = date ? parseYmd(date) : null;
    const hm = /^(\d{1,2}):(\d{2})$/.exec(f.event_time ?? "");
    const eventAt = d && hm ? zonedToUtc(d.y, d.m, d.d, Number(hm[1]), Number(hm[2]), this.theirTz) : null;
    return planCheckins({ now, eventDate: date, relation: f.relation, once: once || (f.repeat ?? "none") !== "none", callPlanAt: callDay && remindAt ? null : this.callPlan(f, date, now), eventAt, zones: this.zones, remindAt });
  }

  /** "Around 2 my time" becomes an instant: on the day of the event, or the next time that hour comes round. */
  private callPlan(f: Followup, date: string | null, now: number): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(f.call_time ?? "");
    if (!m) return null;
    const tz = f.call_zone === "theirs" ? this.theirTz : this.homeTz;
    let day = date ?? ymd(localParts(now, tz));
    for (let i = 0; i < 2; i++) {
      const p = parseYmd(day)!;
      const at = zonedToUtc(p.y, p.m, p.d, Number(m[1]), Number(m[2]), tz);
      if (at > now || date) return at;
      day = addDays(day, 1);
    }
    return null;
  }

  // ---- buttons -------------------------------------------------------------

  private async onButton(data: string, msg: TgMessage): Promise<void> {
    const [action, arg, many] = data.split(":");
    const id = Number(arg);
    const now = Date.now();

    if (action === "noop") return clearButtons(this.env, this.chatId, msg.message_id);
    if (action === "demo") {
      // "More languages" and "Back" swap the keys under the same message.
      if (arg === "more" || arg === "first") return setButtons(this.env, this.chatId, msg.message_id, demoKeys(arg === "more"));
      await clearButtons(this.env, this.chatId, msg.message_id);
      return this.onDemo(arg);
    }
    if (action === "forget") {
      for (const t of ["threads", "items", "checkins", "inbox", "notes", "tr", "contacts", "phones"]) this.sql.exec(`DELETE FROM ${t}`);
      this.set("awaiting", null);
      this.set("linking", null);
      this.set("digest_at", null);
      await editText(this.env, this.chatId, msg.message_id, "Done. I hold nothing about your people now.");
      return;
    }

    if (action === "cal") return this.onCalendar(arg.split(",").map(Number));
    // "Undo" or "Change" under several saved things: show one button for each, so they can say which.
    if (action === "pick") {
      const ids = many ?? "";
      if (arg === "back") return setButtons(this.env, this.chatId, msg.message_id, await this.manyButtons(ids));
      const open = ids.split(",").map((x) => this.thread(Number(x))).filter((t): t is ThreadRow => Boolean(t) && t!.status === "open");
      if (open.length === 0) return clearButtons(this.env, this.chatId, msg.message_id);
      const rows: Button[][] = [];
      for (const t of open) rows.push([{ text: `${arg === "undo" ? "↩" : "✎"} ${t.person}: ${await this.titleOf(t)}`.slice(0, 48), callback_data: `${arg}:${t.id}:m` }]);
      rows.push([{ text: "«", callback_data: `pick:back:${ids}` }]);
      return setButtons(this.env, this.chatId, msg.message_id, rows);
    }

    if (action === "undo" || action === "edit") {
      const saved = this.thread(id);
      // In a message that confirms several things, the other rows of buttons must stay.
      if (!saved || saved.status !== "open") return many ? undefined : clearButtons(this.env, this.chatId, msg.message_id);
      if (action === "undo") {
        this.dropThread(id);
        if (many) await this.say(esc(await this.own("removedOne", { person: saved.person, title: await this.titleOf(saved) })));
        else await editText(this.env, this.chatId, msg.message_id, esc(await this.own("removed")));
        await this.scheduleNext();
        return;
      }
      this.set("awaiting", JSON.stringify({ kind: "fix", thread: id }));
      await this.say(esc(await this.own("whatChange")));
      return;
    }

    // Everything below acts on a check-in.
    const c = this.one<CheckinRow>("SELECT * FROM checkins WHERE id = ?", id);
    const t = c ? this.thread(c.thread_id) : null;
    if (!c || !t) return clearButtons(this.env, this.chatId, msg.message_id);

    if (action === "call" && c.status === "sent") {
      this.sql.exec("UPDATE checkins SET status = 'acted', followup_at = ? WHERE id = ?", now + (t.demo ? 0.5 * MIN : 25 * MIN), id);
      await clearButtons(this.env, this.chatId, msg.message_id);
      await this.sayWithChat(esc(await this.own("callReply", { person: t.handler || t.person }, this.langOf(t))), t.demo ? undefined : await this.chatButton(t.handler || t.person));
    } else if (action === "later" && c.status === "sent") {
      const at = now + (t.demo ? 1 : 3 * 60) * MIN;
      this.sql.exec("UPDATE checkins SET status = 'pending', due_at = ?, followup_at = NULL WHERE id = ?", at, id);
      await clearButtons(this.env, this.chatId, msg.message_id);
      // In the demo the reminder is back in a minute, and the visitor's clock is not known: no time is named.
      await this.say(esc(t.demo ? await this.own("againAt", {}, this.langOf(t)) : await this.remindAgain(at)));
    } else if (action === "skip" && c.status === "sent") {
      this.sql.exec("UPDATE checkins SET status = 'skipped' WHERE id = ?", id);
      await clearButtons(this.env, this.chatId, msg.message_id);
      // In the demo there is nothing more to come, so it ends the way it would have ended.
      if (t.demo) await this.endDemo(t);
      else await this.say(esc(await this.progress(t)));
    } else if (action === "close" || action === "same") {
      this.sql.exec("UPDATE checkins SET status = 'done' WHERE id = ?", id);
      this.set("awaiting", null);
      await clearButtons(this.env, this.chatId, msg.message_id);
      if (t.demo) {
        await this.endDemo(t);
      } else if (action === "close") {
        this.closeThread(t.id);
        this.note(t, "All good.");
        await this.say(esc(await this.own("done", { person: t.person })));
      } else {
        await this.say(esc(await this.progress(t)));
      }
    } else {
      await clearButtons(this.env, this.chatId, msg.message_id);
    }
    await this.scheduleNext();
  }

  // ---- threads -------------------------------------------------------------

  private thread(id: number): ThreadRow | null {
    return this.one<ThreadRow>("SELECT * FROM threads WHERE id = ?", id);
  }

  private saveThread(f: Followup, memoMsg: number | null, plan: PlannedCheckin[], now: number, demo: boolean, lang = this.lang): number {
    const date = parseYmd(f.event_date) ? f.event_date : null;
    const repeat = f.repeat && f.repeat !== "none" && date ? f.repeat : null;
    // A corrected thing keeps its number, so the buttons under the earlier message still find it.
    const reuse = this.reuseId;
    this.reuseId = null;
    this.sql.exec("INSERT INTO threads (id, person, relation, title, event_date, memo_msg, demo, lang, repeat, title_own, event_time, call_time, call_zone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", reuse, f.person, f.relation, f.title, date, memoMsg, demo ? 1 : 0, lang, repeat, f.title_own || null, f.event_time || null, f.call_time || null, f.call_time ? f.call_zone : null, now);
    const id = this.one<{ id: number }>("SELECT last_insert_rowid() AS id")!.id;
    if (!demo && !this.get("digest_at")) this.set("digest_at", String(this.nextSunday(now)));
    // Row ids are reused after a delete: nothing left over from an earlier thread may attach to this one.
    for (const table of ["items", "checkins"]) this.sql.exec(`DELETE FROM ${table} WHERE thread_id = ?`, id);
    for (const a of f.ask) this.sql.exec("INSERT INTO items (thread_id, kind, text) VALUES (?, 'ask', ?)", id, a);
    if (f.ask.length && f.ask_own) this.sql.exec("INSERT INTO items (thread_id, kind, text) VALUES (?, 'ask_own', ?)", id, f.ask_own);
    for (const t of f.tell) this.sql.exec("INSERT INTO items (thread_id, kind, text) VALUES (?, 'tell', ?)", id, t);
    for (const p of plan) this.sql.exec("INSERT INTO checkins (thread_id, due_at, label) VALUES (?, ?, ?)", id, p.dueAt, p.label);
    if (f.gentle) this.sql.exec("UPDATE threads SET gentle = 1 WHERE id = ?", id);
    if (f.kind && date) this.sql.exec("UPDATE threads SET kind = ? WHERE id = ?", f.kind, id);
    if (f.handled_by) this.sql.exec("UPDATE threads SET handler = ? WHERE id = ?", f.handled_by, id);
    // Second-hand news is kept as second-hand: the briefing then shows who it came from, apart from what the person said themselves.
    if (!demo && f.told_by) this.sql.exec("INSERT INTO notes (thread_id, person, text, at) VALUES (?, ?, ?, ?)", id, f.person, `${f.title} (${f.told_by})`, now);
    return id;
  }

  private closeThread(id: number): void {
    const t = this.thread(id);
    this.sql.exec("UPDATE threads SET status = 'closed' WHERE id = ?", id);
    this.sql.exec("UPDATE checkins SET status = 'skipped' WHERE thread_id = ? AND status IN ('pending', 'sent', 'acted')", id);
    if (t?.repeat && t.event_date && !t.demo) this.repeatThread(t);
  }

  /** A birthday or a monthly check-up comes round again: open the next one, with one reminder on the day. */
  private repeatThread(t: ThreadRow): void {
    const now = Date.now();
    const today = ymd(localParts(now, this.theirTz));
    let date = t.event_date!;
    // A bill paid before its day still belongs to this month: the next one is next month's.
    for (let i = 0; i < 60 && (date <= today || (i === 0 && kindOf(t))); i++) {
      const d = parseYmd(date)!;
      if (t.repeat === "weekly") date = addDays(date, 7);
      else {
        const m = t.repeat === "monthly" ? d.m + 1 : d.m;
        const y = (t.repeat === "yearly" ? d.y + 1 : d.y) + (m > 12 ? 1 : 0);
        date = `${y}-${String(m > 12 ? 1 : m).padStart(2, "0")}-${String(Math.min(d.d, 28)).padStart(2, "0")}`;
      }
    }
    if (date <= today) return;
    const items = this.rows<{ kind: string; text: string }>("SELECT kind, text FROM items WHERE thread_id = ? ORDER BY id", t.id);
    const f: Followup = {
      person: t.person, relation: t.relation, title: t.title, event_date: date, date_phrase: "",
      ask: items.filter((i) => i.kind === "ask").map((i) => i.text), tell: items.filter((i) => i.kind === "tell").map((i) => i.text),
      evidence: "", call_time: "", call_zone: "mine", repeat: t.repeat as Followup["repeat"],
      title_own: t.title_own ?? "", ask_own: items.find((i) => i.kind === "ask_own")?.text ?? "", kind: kindOf(t), handled_by: t.handler ?? undefined,
    };
    this.saveThread(f, t.memo_msg, this.plan(f, now, true), now, false);
  }

  private note(t: ThreadRow, text: string): void {
    if (t.demo) return;
    this.sql.exec("INSERT INTO notes (thread_id, person, text, at) VALUES (?, ?, ?, ?)", t.id, t.person, text.slice(0, 400), Date.now());
  }

  /** Threads about a person, matched loosely: "amma" finds "Amma". Open ones first. */
  private threadsFor(person: string): ThreadRow[] {
    const key = person.trim().toLowerCase();
    if (!key) return [];
    return this.rows<ThreadRow>("SELECT * FROM threads WHERE demo = 0 ORDER BY status DESC, id DESC").filter((t) => {
      const name = t.person.toLowerCase();
      return name === key || name.includes(key) || key.includes(name) || sameKin(name, key);
    });
  }

  private nextSunday(now: number): number {
    const p = localParts(now, this.homeTz);
    for (let i = 0; i < 8; i++) {
      const d = parseYmd(addDays(ymd(p), (7 - p.weekday) % 7 + i * 7))!;
      const at = zonedToUtc(d.y, d.m, d.d, 10, 0, this.homeTz);
      if (at > now + 60 * MIN) return at;
    }
    return now + 7 * 24 * 60 * MIN;
  }

  /** "1 of 3 check-ins done. Next: Fri 1 Jan, 12:15." Closes the thread when nothing is left. */
  private progress(t: ThreadRow): Promise<string> {
    const all = this.rows<CheckinRow>("SELECT * FROM checkins WHERE thread_id = ? AND label != 'doctor' ORDER BY due_at", t.id);
    const next = all.find((c) => c.status === "pending");
    if (!next && !all.some((c) => ["sent", "acted", "asked"].includes(c.status))) {
      this.closeThread(t.id);
      return this.own("last", { person: t.person }, this.langOf(t));
    }
    return next ? this.remindAgain(next.due_at, t.person) : this.own("waiting", { person: t.person }, this.langOf(t));
  }

  /** "/language Konkani" keeps Kalaji in one language. "/language auto" goes back to following whatever was last spoken. */
  private async onLanguage(want: string): Promise<void> {
    const w = want.toLowerCase();
    if (w === "auto") {
      this.set("lang_fixed", null);
      return void (await this.say("Okay. I'll answer in whatever language you last used."));
    }
    const code = Object.keys(LANGUAGES).find((c) => LANGUAGES[c].toLowerCase() === w || c.split("-")[0] === w);
    if (!code) {
      const names = Object.values(LANGUAGES).sort().join(", ");
      return void (await this.say(`I listen in ${Object.keys(LANGUAGES).length} languages: ${esc(names)}.\n\nI answer in the one you last used. To keep me in one: <code>/language Konkani</code>. To go back: <code>/language auto</code>.`));
    }
    this.set("lang", code);
    this.set("lang_fixed", "1");
    await this.say(`Okay, ${LANGUAGES[code]} from here on.${canSpeak(code) ? "" : " Reminders in it come as text: Sarvam has no voice for it yet."}`);
  }

  /** "/city Pune" sets where you are; "/theircity Mysuru" sets where your people are. */
  private async onCity(text: string): Promise<void> {
    const theirs = text.startsWith("/theircity");
    const place = text.replace(/^\/\w+\s*/, "").trim();
    if (!place) {
      await this.say(`You're on ${esc(this.homeTz)} time, and I assume your people are on ${esc(this.theirTz)} time.\n\nTo change it: <code>/city Pune</code> for where you are, <code>/theircity Mysuru</code> for where they are.`);
      return;
    }
    const zone = await findTimeZone(this.env, place);
    if (!zone) return void (await this.say("I couldn't place that. Try the nearest big city."));
    this.set(theirs ? "their_tz" : "home_tz", zone);
    await this.say(`Done. ${theirs ? "For them" : "For you"} it's ${fmtWhen(Date.now(), { tz: zone, lang: "en-IN", now: Date.now(), only: "time" })} now (${esc(zone)}).`);
  }

  private async onThreads(): Promise<void> {
    const open = this.rows<ThreadRow>("SELECT * FROM threads WHERE status = 'open' ORDER BY id");
    if (open.length === 0) return void (await this.say("Nothing on my list right now. Send a voice note whenever someone is on your mind."));
    const lines = open.map((t) => {
      const all = this.rows<CheckinRow>("SELECT * FROM checkins WHERE thread_id = ? AND label != 'doctor' ORDER BY due_at", t.id);
      const done = all.filter((c) => c.status === "done").length;
      const next = all.find((c) => c.status === "pending");
      const unanswered = all.filter((c) => c.status === "sent").length;
      return (
        `<b>${esc(t.person)}</b> · ${esc(t.title)}${t.event_date ? ` · ${this.when(t.event_date, "label", "en-IN", this.theirTz)}` : ""}\n` +
        (next ? `⏰ ${this.when(next.due_at, "label", "en-IN")}` : "No more reminders planned") + (unanswered ? ` · ${unanswered} waiting on you` : "")
      );
    });
    await this.say(lines.join("\n\n"));
  }

  // ---- before a call, the people list, the week -----------------------------

  /** "Calling Amma": everything open with her, and what she said last time, spoken in a few seconds. */
  private async onBrief(person: string): Promise<void> {
    if (!person) return void (await this.say("Who are you calling? For example: <code>/brief Amma</code>"));
    person = this.whoIs(person);
    const all = this.threadsFor(person);
    const key = person.trim().toLowerCase();
    const noted = this.rows<{ person: string }>("SELECT DISTINCT person FROM notes").find((n) => n.person.toLowerCase() === key || n.person.toLowerCase().includes(key) || key.includes(n.person.toLowerCase()) || sameKin(n.person, key));
    if (all.length === 0 && !noted) return void (await this.say(esc(await this.own("nothingAbout", { person: this.whoIs(person) })), await this.chatButton(this.whoIs(person))));
    const name = all[0]?.person ?? noted!.person;
    const open = all.filter((t) => t.status === "open").slice(0, 4);
    const last = this.rows<{ text: string; at: number }>("SELECT text, at FROM notes WHERE person = ? ORDER BY at DESC LIMIT 2", name);

    // Said back in their own words where Kalaji has them: the matter as they named it, the note as they gave it.
    const said: string[] = [name];
    const lines: string[] = [`<b>📞 ${esc(name)}</b>`];
    for (const t of open) {
      const [title, q] = await Promise.all([this.titleOf(t), this.questionOf(t)]);
      // "How did it go?" is not a question for something that has not happened yet.
      const ahead = !!t.event_date && t.event_date > ymd(localParts(Date.now(), this.theirTz));
      const own = q && !ahead ? [q] : [];
      lines.push("", `<b>${esc(title)}</b>${t.event_date ? ` · ${esc(this.when(t.event_date, "label", this.lang, this.theirTz))}` : ""}`, ...own.map((a) => `• ${esc(a)}`));
      said.push(title, ...own);
    }
    if (last.length) {
      const lastTime = await this.own("lastTime");
      lines.push("", `<i>${esc(lastTime)}</i>`, ...last.map((n) => `• ${esc(n.text)}`));
      if (!/\d/.test(last[0].text)) said.push(`${lastTime}: ${last[0].text}`);
    }
    if (open.length === 0 && last.length === 0) lines.push("", esc(await this.own("nothingOpen")));
    const words = lines.join("\n");

    await typing(this.env, this.chatId);
    // Spoken only when there is something to ask or something said last time: a name and a matter alone are quicker read.
    const spoken = said.length > 1 + open.length ? said.map((x) => x.replace(/[.?!।]+$/, "")).join(". ").slice(0, 600) + "." : "";
    if (spoken && words.length < 1000) {
      try {
        if (await this.sayWithChat(words, await this.chatButton(name), await speak(this.env, spoken, this.lang))) return;
      } catch (err) {
        console.log("voice failed", String(err));
      }
    }
    await this.sayWithChat(words, await this.chatButton(name));
  }

  // ---- their Telegram chat, and the calendar --------------------------------

  private knownPeople(): string[] {
    return this.rows<{ person: string }>("SELECT DISTINCT person FROM threads WHERE demo = 0 UNION SELECT DISTINCT person FROM notes UNION SELECT person FROM contacts UNION SELECT person FROM phones").map((r) => r.person);
  }

  private contactOf(person: string): { person: string; tg_id: number; username: string | null; name: string | null } | null {
    return this.byPerson("contacts", person);
  }

  /**
   * A button that opens the chat with that person, where the call button is one tap away.
   * A bot cannot place a call itself. Without a username the link works only if their privacy settings allow it.
   */
  private async chatButton(person: string): Promise<Button[][] | undefined> {
    const rows: Button[][] = [];
    const c = this.contactOf(person);
    if (c) rows.push([{ text: `📞 ${await this.own("openChat", { person: c.person })}`, url: c.username ? `https://t.me/${c.username}` : `tg://user?id=${c.tg_id}` }]);
    // No link can start a WhatsApp call. This one opens the chat, and the call button is at the top of it.
    const p = this.byPerson<{ person: string; phone: string }>("phones", person);
    if (p) rows.push([{ text: `💬 ${await this.own("openWa", { person: p.person })}`, url: `https://wa.me/${p.phone}` }]);
    return rows.length ? rows : undefined;
  }

  /** "/link Amma" asks which Telegram contact Amma is. "/unlink Amma" forgets it. "/link" alone lists who is linked. */
  private async onLink(text: string): Promise<void> {
    // "/link Amma +91 98765 43210" gives the number in the same breath.
    const said = text.replace(/^\/\w+\s*/, "").trim();
    const people = this.knownPeople();
    // A name Kalaji knows is taken whole, so "Flat 402 98765 43210" does not lose its 402 to the number.
    const NUM = /^[\s:;,\-–—]*(\(?\s*\+?\d[\d\s().-]{6,20})$/;
    const whole = people.filter((k) => said.toLowerCase().startsWith(k.toLowerCase()) && NUM.test(said.slice(k.length))).sort((a, b) => b.length - a.length)[0];
    const number = whole ? NUM.exec(said.slice(whole.length))![1].trim() : (/\(?\s*\+?\d[\d\s().-]{6,20}$/.exec(said)?.[0] ?? "");
    // "Amma: +91…" and "Amma - +91…" are still Amma.
    const person = (whole ?? (number ? said.slice(0, said.length - number.length) : said)).replace(/[\s:;,(\-–—]+$/, "").trim().slice(0, 40);
    if (text.startsWith("/unlink")) {
      if (person) for (const table of ["contacts", "phones"] as const) for (let r = this.byPerson(table, person); r; r = this.byPerson(table, person)) this.sql.exec(`DELETE FROM ${table} WHERE person = ?`, r.person);
      if (person && this.linking()?.toLowerCase() === person.toLowerCase()) this.set("linking", null);
      return void (await this.say(esc(await this.own("unlinked", { person: person || "?" }))));
    }
    if (!person) {
      const linked = this.rows<{ person: string; name: string | null; phone: string | null }>(
        "SELECT c.person, c.name, p.phone FROM contacts c LEFT JOIN phones p ON p.person = c.person UNION SELECT p.person, NULL, p.phone FROM phones p WHERE p.person NOT IN (SELECT person FROM contacts) ORDER BY 1",
      );
      const list = linked.length ? linked.map((c) => `• <b>${esc(c.person)}</b>${c.name ? ` → Telegram: ${esc(c.name)}` : ""}${c.phone ? ` → WhatsApp: +${esc(c.phone)}` : ""}`).join("\n") + "\n\n" : "";
      return void (await this.say(`${list}${esc(await this.own("linkHow"))}\n<code>/link Amma</code>\n<code>/link Amma +91 98765 43210</code>`));
    }
    // Use the spelling Kalaji already has for this person, so the button turns up on their reminders.
    // A link made earlier under another spelling of capitals is the same person too.
    // "Amma", when what is saved says "Mom", is that same person.
    const name = people.find((k) => k.toLowerCase() === person.toLowerCase()) ?? this.byPerson("contacts", person)?.person ?? this.byPerson("phones", person)?.person ?? this.whoIs(person);
    this.set("linking", JSON.stringify({ person: name, at: Date.now() }));
    if (number) return this.onPhone(number);
    await askForContact(this.env, this.chatId, esc(await this.own("linkAsk", { person: name })), await this.own("linkPick", { person: name }), 1);
  }

  private async onContact(user: { user_id: number; first_name?: string; username?: string } | undefined): Promise<void> {
    const person = this.linking();
    if (!user) return;
    // The picker was left open too long: say how to start again, and put the keyboard away.
    if (!person) return void (await sendAndHideKeyboard(this.env, this.chatId, `${esc(await this.own("linkHow"))}\n<code>/link Amma</code>`));
    this.set("linking", null);
    this.oneSpelling("contacts", person);
    this.sql.exec("INSERT INTO contacts (person, tg_id, username, name) VALUES (?, ?, ?, ?) ON CONFLICT(person) DO UPDATE SET tg_id = excluded.tg_id, username = excluded.username, name = excluded.name", person, user.user_id, user.username ?? null, user.first_name ?? null);
    await sendAndHideKeyboard(this.env, this.chatId, esc(await this.own("linked", { person })));
  }

  /**
   * A phone number for the WhatsApp button: typed, or on a contact card the person chose to send.
   * A card for someone who is also on Telegram links that account too.
   */
  private async onPhone(raw: string, user?: { user_id: number; first_name?: string }): Promise<void> {
    const person = this.linking();
    if (!person) return void (await this.say(`${esc(await this.own("linkHow"))}\n<code>/link Amma</code>`));
    const phone = waDigits(raw, this.theirTz);
    if (!phone) return void (await this.say(esc(await this.own("badNumber"))));
    this.set("linking", null);
    this.oneSpelling("phones", person);
    if (user) this.oneSpelling("contacts", person);
    this.sql.exec("INSERT INTO phones (person, phone) VALUES (?, ?) ON CONFLICT(person) DO UPDATE SET phone = excluded.phone", person, phone);
    // A card for a different account than the one linked before drops the old username, which belonged to that account.
    if (user) this.sql.exec("INSERT INTO contacts (person, tg_id, username, name) VALUES (?, ?, NULL, ?) ON CONFLICT(person) DO UPDATE SET username = CASE WHEN contacts.tg_id = excluded.tg_id THEN contacts.username ELSE NULL END, tg_id = excluded.tg_id, name = excluded.name", person, user.user_id, user.first_name ?? null);
    // The number is said back as saved, so a country code Kalaji had to guess is seen at once.
    await sendAndHideKeyboard(this.env, this.chatId, `${esc(await this.own("linkedWa", { person }))}\n💬 +${phone}`);
  }

  /** What goes in the calendar for one saved thing: the day itself, or the reminder time when there is no day. */
  private async calEvent(t: ThreadRow): Promise<CalEvent | null> {
    const repeat = (t.repeat === "yearly" || t.repeat === "monthly" || t.repeat === "weekly" ? t.repeat : null) as CalEvent["repeat"];
    // A birthday or anything else that repeats carries no question: the one saved belongs to this time only.
    const question = repeat ? "" : await this.questionOf(t).catch(() => "");
    const base = { uid: `kalaji-${t.id}-${t.created_at}@kalaji.dev`, title: `${t.person}: ${await this.titleOf(t)}`, details: [question, "ಕಾಳಜಿ · kalaji.dev"].filter(Boolean).join("\n"), repeat };
    const d = parseYmd(t.event_date ?? "");
    // Something to do yourself is at the time you set for it, on the clock you named; something happening to them is on theirs.
    const mine = !this.one("SELECT 1 AS x FROM items WHERE thread_id = ? AND kind = 'ask'", t.id);
    const todo = mine ? /^(\d{1,2}):(\d{2})$/.exec(t.call_time ?? "") : null;
    const hm = todo ?? /^(\d{1,2}):(\d{2})$/.exec(t.event_time ?? "");
    if (d && hm) {
      const tz = todo ? (t.call_zone === "theirs" ? this.theirTz : this.homeTz) : mine ? this.homeTz : this.theirTz;
      return { ...base, startAt: zonedToUtc(d.y, d.m, d.d, Number(hm[1]), Number(hm[2]), tz) };
    }
    if (d) return { ...base, date: t.event_date! };
    const next = this.one<{ t: number | null }>("SELECT MIN(due_at) AS t FROM checkins WHERE thread_id = ? AND status = 'pending' AND label != 'doctor'", t.id)?.t;
    return next ? { ...base, startAt: next, minutes: 15 } : null;
  }

  /** Send the saved things as a calendar file, with a Google Calendar link for each. */
  private async onCalendar(ids: number[]): Promise<void> {
    const events: CalEvent[] = [];
    for (const id of ids) {
      const t = this.thread(id);
      const e = t && t.status === "open" ? await this.calEvent(t) : null;
      if (e) events.push(e);
    }
    if (events.length === 0) return void (await this.say(esc(await this.own("calNothing"))));
    const file = new TextEncoder().encode(icsFile(events, Date.now()));
    const buttons = events.map((e) => [{ text: events.length > 1 ? `Google · ${e.title}`.slice(0, 40) : "Google Calendar", url: googleLink(e) }]);
    const caption = esc(await this.own("calCaption"));
    if (!(await sendFile(this.env, this.chatId, file, "kalaji.ics", "text/calendar", { caption, buttons }))) await this.say(caption, buttons);
  }

  /** The question in their own words when Kalaji has it in this language; otherwise translated. */
  private questionOf(t: ThreadRow, lang = this.lang): Promise<string> {
    const items = this.rows<{ kind: string; text: string }>("SELECT kind, text FROM items WHERE thread_id = ? AND kind IN ('ask', 'ask_own') ORDER BY id", t.id);
    const own = items.find((i) => i.kind === "ask_own")?.text;
    const english = items.find((i) => i.kind === "ask")?.text;
    if (!english) return Promise.resolve("");
    // The commonest question has a set form in Kannada, built on the matter as they named it.
    if (lang === "kn-IN" && this.get("tone") !== "informal") {
      const noun = t.title_own && t.title_own.split(/\s+/).length <= 3 && !/(ಬೇಕು|ಬೇಕಂತೆ|ತಾರೆ|ತಾರಂತೆ|ದ್ದಾರೆ|ಇದೆ|ಅಂತೆ)$/.test(t.title_own);
      // The model words the same question several ways ("How did it go?", "How was it?", "How is it?").
      // For something with a day, asked once that day has come, they are all this one.
      const howItWent = /^how did .+ go\?$/i.test(english) || (!!t.event_date && /^how (was|is) .+\?$/i.test(english));
      if (howItWent && noun && t.lang === lang) return Promise.resolve(`${t.title_own} ಹೇಗಾಯ್ತು?`);
      if (/^what did the doctor say\??$/i.test(english)) return Promise.resolve("Doctor ಏನು ಹೇಳಿದ್ರು?");
      if (/^how are you feeling( now)?\??$/i.test(english)) return Promise.resolve("ಈಗ ಹೇಗಿದ್ದೀರಾ?");
    }
    // A question that came back in plain English for a memo in another language is not "their own words".
    const inTheirScript = own ? inScriptOf(own, lang) && (lang === "en-IN" || hasOwnScript(own)) : false;
    if (own && t.lang === lang && inTheirScript && this.get("tone") !== "informal") return Promise.resolve(own);
    return this.loc(english, lang);
  }

  /** The matter as the person named it, when they are being answered in the language they named it in. */
  private titleOf(t: { title: string; title_own?: string | null; lang?: string | null }, lang = this.lang): Promise<string> {
    if (t.title_own && (!t.lang || t.lang === lang)) return Promise.resolve(t.title_own);
    return this.loc(t.title, lang);
  }

  private async onPeople(): Promise<void> {
    const threads = this.rows<ThreadRow>("SELECT * FROM threads WHERE demo = 0 ORDER BY id DESC");
    const notedOnly = this.rows<{ person: string }>("SELECT person FROM notes GROUP BY person ORDER BY MAX(at) DESC").map((n) => n.person);
    if (threads.length === 0 && notedOnly.length === 0) return void (await this.say(esc(await this.own("nobody"))));
    const names = [...new Set([...threads.map((t) => t.person), ...notedOnly])].slice(0, 15);
    const blocks: string[] = [];
    for (const name of names) {
      const open = threads.filter((t) => t.person === name && t.status === "open");
      const next = this.one<{ t: number | null }>("SELECT MIN(c.due_at) AS t FROM checkins c JOIN threads th ON th.id = c.thread_id WHERE th.person = ? AND th.demo = 0 AND c.status = 'pending' AND c.label != 'doctor'", name)?.t;
      const last = this.one<{ text: string; at: number }>("SELECT text, at FROM notes WHERE person = ? ORDER BY at DESC LIMIT 1", name);
      const lines = [`<b>${esc(name)}</b>`];
      if (open.length) lines.push((await Promise.all(open.map((t) => this.titleOf(t)))).map(esc).join(" · "));
      if (next) lines.push(`⏰ ${esc(this.when(next))}`);
      if (last) lines.push(`<i>${esc(this.when(ymd(localParts(last.at, this.homeTz))))}: ${esc(last.text)}</i>`);
      if (!open.length && !last) lines.push(`<i>${esc(await this.own("nothingOpen"))}</i>`);
      blocks.push(lines.join("\n"));
    }
    await this.say(blocks.join("\n\n") + `\n\n<i>${esc(await this.own("briefHint"))}</i>`);
  }

  /** Sunday morning: who you heard about, what is coming, and who has gone quiet. Says nothing if there is nothing to say. */
  /**
   * What falls due at home from today to the end of the month, by person: bills, premiums, tablets running out,
   * appointments. In the last ten days of a month the next month is taken in too.
   */
  private monthItems(now: number): ThreadRow[] {
    const today = ymd(localParts(now, this.theirTz));
    const d = parseYmd(today)!;
    const lastOf = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
    const end = this.monthSpills(now) ? (d.m === 12 ? lastOf(d.y + 1, 1) : lastOf(d.y, d.m + 1)) : lastOf(d.y, d.m);
    return this.rows<ThreadRow>("SELECT * FROM threads WHERE demo = 0 AND status = 'open' AND event_date >= ? AND event_date <= ? ORDER BY event_date, id LIMIT 24", today, end);
  }

  /** In the last ten days of a month, "this month" would be short: the window runs to the end of the next one. */
  private monthSpills(now: number): boolean {
    return parseYmd(ymd(localParts(now, this.theirTz)))!.d > 21;
  }

  /** The month's lines for the message and for the voice: one line per person, their matters in order of day. */
  private async monthLines(items: ThreadRow[]): Promise<{ lines: string[]; spoken: string }> {
    const people = [...new Set(items.map((t) => t.person))];
    const titles = new Map<number, string>();
    for (const t of items) titles.set(t.id, await this.titleOf(t));
    const of = (p: string) => items.filter((t) => t.person === p);
    return {
      lines: people.map((p) => `• <b>${esc(p)}</b>: ${of(p).map((t) => `${esc(titles.get(t.id)!)} (${esc(this.when(t.event_date!, "label", this.lang, this.theirTz))})`).join(" · ")}`),
      spoken: people.map((p) => `${p}: ${of(p).map((t) => titles.get(t.id)!).join(", ")}`).join(". "),
    };
  }

  private async sendMonth(): Promise<void> {
    const items = this.monthItems(Date.now());
    if (items.length === 0) return void (await this.say(esc(await this.own("monthNone"))));
    const [title, m] = await Promise.all([this.own(this.monthSpills(Date.now()) ? "monthAhead" : "monthTitle"), this.monthLines(items)]);
    await this.aloud(`${title}. ${m.spoken}.`, `<b>🏠 ${esc(title)}</b>\n${m.lines.join("\n")}`);
  }

  /**
   * The day before a doctor's visit, when something was noted about that person in the weeks before it,
   * a note is planned. It is only planned once there is something to say, and never for a visit tomorrow or today.
   */
  private planDoctorNotes(): void {
    const now = Date.now();
    const from = addDays(ymd(localParts(now, this.theirTz)), 2);
    for (const t of this.rows<ThreadRow>("SELECT * FROM threads WHERE demo = 0 AND status = 'open' AND kind IS NULL AND event_date >= ? AND id NOT IN (SELECT thread_id FROM checkins WHERE label = 'doctor')", from)) {
      if (!DOCTOR.test(t.title)) continue;
      if (this.notedAbout(t, now).length === 0) continue;
      const at = slotFor(addDays(t.event_date!, -1), this.zones);
      if (at > now) this.sql.exec("INSERT INTO checkins (thread_id, due_at, label) VALUES (?, ?, 'doctor')", t.id, at);
    }
  }

  /** What was kept about a person in the four weeks before a visit, apart from the visit itself: notes, and the other matters by name. */
  private notedAbout(t: ThreadRow, now: number): string[] {
    const since = now - 28 * 24 * 60 * MIN;
    const notes = this.rows<{ text: string }>("SELECT text FROM notes WHERE person = ? COLLATE NOCASE AND thread_id != ? AND at > ? ORDER BY at DESC LIMIT 6", t.person, t.id, since).map((n) => n.text);
    const matters = this.rows<{ title: string; title_own: string | null }>("SELECT title, title_own FROM threads WHERE demo = 0 AND person = ? COLLATE NOCASE AND id != ? AND kind IS NULL AND created_at > ? ORDER BY id DESC LIMIT 6", t.person, t.id, since).filter((m) => !DOCTOR.test(m.title)).map((m) => m.title_own || m.title);
    return [...new Set([...notes, ...matters])].slice(0, 10);
  }

  /** What to tell the doctor: the notes about the person a model picked as worth raising, in the words they were kept in. */
  private async sendDoctorNote(c: CheckinRow): Promise<void> {
    const t = this.thread(c.thread_id);
    if (!t || t.status !== "open" || t.demo) return;
    const notes = this.notedAbout(t, Date.now());
    const picked = (await forDoctor(this.env, t.title, notes)).map((i) => notes[i].slice(0, 160));
    if (picked.length === 0) return;
    const lang = this.langOf(t);
    const tomorrow = t.event_date === addDays(ymd(localParts(Date.now(), this.theirTz)), 1);
    const [opening, heading] = await Promise.all([
      this.own(tomorrow ? "docTomorrow" : "openSoon", { person: t.person, title: lang === "kn-IN" ? await this.titleOf(t, lang) : t.title }, lang),
      this.own("docTell", {}, lang),
    ]);
    const words = [`<b>🩺 ${esc(opening)}</b>`, esc(heading), ...picked.map((n) => `• ${esc(n)}`)].join("\n");
    await this.aloud(`${opening} ${heading} ${picked.join(". ")}.`, words, await this.chatButton(t.handler || t.person), t.memo_msg);
  }

  private async sendDigest(asked = false): Promise<void> {
    const now = Date.now();
    const week = 7 * 24 * 60 * MIN;
    const heard = this.rows<{ person: string; text: string }>("SELECT person, text FROM notes WHERE at > ? ORDER BY at DESC LIMIT 6", now - week);
    const coming = this.rows<{ person: string; title: string; title_own: string | null; lang: string | null; due_at: number }>(
      "SELECT th.person, th.title, th.title_own, th.lang, MIN(c.due_at) AS due_at FROM checkins c JOIN threads th ON th.id = c.thread_id WHERE th.demo = 0 AND th.status = 'open' AND c.status = 'pending' AND c.label != 'doctor' AND c.due_at < ? GROUP BY th.id ORDER BY due_at LIMIT 6",
      now + week,
    );
    const seen = this.rows<{ person: string; at: number }>(
      "SELECT person, MAX(at) AS at FROM (SELECT person, created_at AS at FROM threads WHERE demo = 0 UNION ALL SELECT person, at FROM notes) GROUP BY person",
    );
    const quiet = seen.filter((p) => p.at < now - 3 * week && !coming.some((c) => c.person === p.person)).map((p) => p.person).slice(0, 5);
    // On the first Sunday of a month the summary also says what falls due at home this month.
    const month = !asked && parseYmd(ymd(localParts(now, this.homeTz)))!.d <= 7 ? this.monthItems(now) : [];
    const monthly = month.length ? await this.monthLines(month) : null;
    if (!heard.length && !coming.length && !quiet.length && !monthly) {
      if (asked) await this.say(esc(await this.own("weekNone")));
      return;
    }

    const [title, hHeard, hComing, hQuiet] = await Promise.all([this.own("weekTitle"), this.own("weekHeard"), this.own("weekComing"), this.own("weekQuiet")]);
    const titles = await Promise.all(coming.map((c) => this.titleOf(c)));
    const lines = [`<b>🗓 ${esc(title)}</b>`];
    // With several things open, a Sarvam-hosted agent is asked which one to raise first. It is told the matters
    // and their days and never a name, it answers with a number, and the sentence around that number is written here.
    const days = (ms: number) => Math.max(0, Math.round(ms / (24 * 60 * MIN)));
    const matters = [
      ...coming.map((c) => `${c.title}, due in ${days(c.due_at - now)} days`),
      ...quiet.map((p) => `someone not heard from for ${days(now - (seen.find((x) => x.person === p)?.at ?? now))} days`),
    ];
    const pick = await pickFirst(this.env, matters);
    const first = pick === null ? "" : pick < coming.length ? `${coming[pick].person} · ${titles[pick]}` : quiet[pick - coming.length];
    if (first) lines.push("", `<b>${esc(await this.own("weekFirst"))}</b> ${esc(first)}`);
    if (heard.length) lines.push("", `<b>${esc(hHeard)}</b>`, ...heard.map((n) => `• ${esc(n.person)}: ${esc(n.text)}`));
    if (coming.length) lines.push("", `<b>${esc(hComing)}</b>`, ...coming.map((c, i) => `• ${esc(c.person)} · ${esc(titles[i])} · ${esc(this.when(c.due_at))}`));
    // Someone who has gone quiet is named with the last thing heard about them, in the words it was kept in.
    // That is what gives you something to ask; a bare name only gives you guilt.
    // "All good" alone says little, so the matter it was said about goes in front of it.
    const lastHeard = (person: string): string => {
      const n = this.one<{ text: string; title: string | null }>("SELECT n.text, th.title FROM notes n LEFT JOIN threads th ON th.id = n.thread_id WHERE n.person = ? COLLATE NOCASE ORDER BY n.at DESC LIMIT 1", person);
      if (n) return n.title && !n.text.toLowerCase().includes(n.title.toLowerCase()) ? `${n.title} · ${n.text}` : n.text;
      return this.one<{ title: string }>("SELECT title FROM threads WHERE demo = 0 AND person = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1", person)?.title ?? "";
    };
    if (quiet.length) lines.push("", `<b>${esc(hQuiet)}</b>`, ...quiet.map((p) => (lastHeard(p) ? `• ${esc(p)}: ${esc(lastHeard(p).slice(0, 140))}` : `• ${esc(p)}`)));
    const hMonth = monthly ? await this.own("monthTitle") : "";
    if (monthly) lines.push("", `<b>🏠 ${esc(hMonth)}</b>`, ...monthly.lines);
    const words = lines.join("\n");

    // The voice says the same headings with names and matters only: no dates, so no digits.
    const spoken = [
      title,
      heard.length ? `${hHeard}: ${[...new Set(heard.map((n) => n.person))].join(", ")}` : "",
      coming.length ? `${hComing}: ${coming.map((c, i) => `${c.person}, ${titles[i]}`).join("; ")}` : "",
      quiet.length ? `${hQuiet}: ${quiet.join(", ")}` : "",
      monthly ? `${hMonth}. ${monthly.spoken}` : "",
    ].filter(Boolean).join(". ").slice(0, 600) + ".";
    if (spoken && words.length < 1000) {
      try {
        if (await sendVoice(this.env, this.chatId, await speak(this.env, spoken, this.lang), { caption: words })) return;
      } catch (err) {
        console.log("voice failed", String(err));
      }
    }
    await this.say(words);
  }

  // ---- the nudge -----------------------------------------------------------

  private async sendNudge(c: CheckinRow): Promise<void> {
    const t = this.thread(c.thread_id);
    if (!t || t.status !== "open") return;
    const items = this.rows<{ kind: string; text: string }>("SELECT kind, text FROM items WHERE thread_id = ? ORDER BY id", t.id);
    const asks = items.filter((i) => i.kind === "ask").map((i) => i.text);
    const tells = items.filter((i) => i.kind === "tell").map((i) => i.text);
    const now = Date.now();
    const lang = this.langOf(t);

    // How long ago the day was is worked out now, so a postponed reminder never says "today" a day late.
    const today = ymd(localParts(now, this.theirTz));
    const days = t.event_date ? Math.round((Date.parse(today) - Date.parse(t.event_date)) / 86_400_000) : null;
    const kind = kindOf(t);
    const key =
      kind === "pay" && days !== null ? (days < -1 ? "paySoon" : days === -1 ? "payTomorrow" : days === 0 ? "payToday" : days === 1 ? "payYesterday" : "payLate")
      : kind === "stock" && days !== null ? (days < 0 ? "stockSoon" : "stockOut")
      : days === null ? "openCall" : days < 0 ? "openSoon" : days === 0 ? "openToday" : days === 1 ? "openYesterday" : days >= 6 ? "openWeek" : "openDays";

    // Fixed sentences filled with what was saved. The question is translated once and used for both
    // the voice and the message, so the two can never differ. No model writes freely, and no digits are spoken.
    const [openingOwn, question, ...tellsOwn] = await Promise.all([
      this.own(key, { person: t.person, title: lang === "kn-IN" ? await this.titleOf(t, lang) : t.title }, lang),
      this.questionOf(t, lang),
      ...tells.slice(0, 2).map((x) => this.loc(x, lang)),
    ]);
    const to = t.handler || t.person;
    const handled = t.handler ? await this.own("handledBy", { who: t.handler }, lang) : "";
    const draft = question ? `${to}, ${afterName(question)}` : "";
    this.sql.exec("UPDATE checkins SET draft = ? WHERE id = ?", draft, c.id);
    const spoken = [openingOwn, handled, question, ...tellsOwn].filter(Boolean).join(" ");

    const [calling, send, later, skip] = await Promise.all([this.own("calling", {}, lang), this.own("send", {}, lang), this.own("later", {}, lang), this.own("skip", {}, lang)]);
    const lines = [`<b>${esc(openingOwn)}</b>`];
    if (handled) lines.push(esc(handled));
    if (draft) lines.push(`<blockquote>${esc(draft)}</blockquote>`);
    for (const x of tellsOwn) lines.push(`• ${esc(x)}`);
    const words = lines.join("\n");

    const row1: Button[] = [{ text: `📞 ${calling}`, callback_data: `call:${c.id}` }];
    // With the person's number linked, the message opens in their own WhatsApp chat; without it, WhatsApp asks whom to send it to.
    const wa = this.byPerson<{ person: string; phone: string }>("phones", to)?.phone ?? "";
    if (draft) row1.push({ text: `💬 ${send}`, url: `https://wa.me/${t.demo ? "" : wa}?text=${encodeURIComponent(draft)}` });
    const buttons = [row1, [{ text: later, callback_data: `later:${c.id}` }, { text: skip, callback_data: `skip:${c.id}` }]];

    // One message: the spoken reminder, the words under it, and the buttons. Text alone if the voice fails.
    let card: number | null = null;
    if (spoken && words.length < 1000) {
      try {
        card = await sendVoice(this.env, this.chatId, await speak(this.env, spoken, lang), { replyTo: t.memo_msg, caption: words, buttons });
      } catch (err) {
        console.log("voice failed", String(err));
      }
    }
    if (!card) card = await this.say(words, buttons, t.memo_msg);
    if (card) this.sql.exec("UPDATE checkins SET card_msg = ? WHERE id = ?", card, c.id);
  }

  // ---- closing the loop ----------------------------------------------------

  private async askOutcome(c: CheckinRow): Promise<void> {
    const t = this.thread(c.thread_id);
    if (!t || t.status !== "open") return;
    if (c.card_msg) await clearButtons(this.env, this.chatId, c.card_msg);
    const lang = this.langOf(t);
    const [question, good, nothing] = await Promise.all([this.own("how", { person: t.person }, lang), this.own("allGood", {}, lang), this.own("nothingNew", {}, lang)]);
    const asked = await this.say(`<b>${esc(question)}</b>`, [[{ text: `👍 ${good}`, callback_data: `close:${c.id}` }, { text: nothing, callback_data: `same:${c.id}` }]]);
    this.set("awaiting", JSON.stringify({ kind: "outcome", checkin: c.id, msg: asked, at: Date.now() }));
  }

  private async onOutcome(waiting: { checkin: number; msg?: number | null }, said: string, msgId: number, wasVoice: boolean): Promise<void> {
    const c = this.one<CheckinRow>("SELECT * FROM checkins WHERE id = ?", waiting.checkin);
    const t = c ? this.thread(c.thread_id) : null;
    if (!c || !t) {
      this.set("awaiting", null);
      return this.onMemo(said, msgId, wasVoice);
    }
    // The invented family of the demo is never mixed with real people, and its answer is not sent to a model.
    if (t.demo) {
      this.set("awaiting", null);
      if (waiting.msg) await clearButtons(this.env, this.chatId, waiting.msg);
      await this.say(esc(await this.own("noted", {}, this.langOf(t))), undefined, msgId);
      return this.endDemo(t);
    }
    await typing(this.env, this.chatId);
    const kind = kindOf(t);
    const out = await readOutcome(this.env, `${t.person}, ${t.title}`, said, kind);

    // The reply is about someone or something else: treat it as a new memo and keep the question open.
    // The question stays on screen with its buttons; it is not asked a second time.
    if (!out.about_this) {
      this.set("awaiting", null);
      return this.onMemo(said, msgId, wasVoice);
    }

    this.set("awaiting", null);
    if (waiting.msg) await clearButtons(this.env, this.chatId, waiting.msg);
    this.sql.exec("UPDATE checkins SET status = 'done' WHERE id = ?", c.id);

    // What they said is kept as they said it; a long ramble is kept as one sentence.
    const kept = said.trim().length <= 240 ? said.trim() : out.summary ? await this.loc(out.summary) : said.trim().slice(0, 240);
    if (!out.waiting || out.resolved) this.note(t, kept);

    // Not asked yet, or no answer yet: the next reminder stands.
    if (out.waiting) {
      // A bill not yet paid, or tablets not yet bought, with no reminder left: asked about once more, two days on.
      if (kind && !this.one("SELECT id FROM checkins WHERE thread_id = ? AND status = 'pending' AND label != 'doctor'", t.id)) {
        this.sql.exec("INSERT INTO checkins (thread_id, due_at, label) VALUES (?, ?, 'next call')", t.id, slotFor(addDays(ymd(localParts(Date.now(), this.homeTz)), 2), this.zones));
      }
      await this.say(esc(await this.progress(t)), undefined, msgId);
      return void (await this.scheduleNext());
    }

    // They asked and heard back, so this one is finished. Anything with a new date in the reply
    // (a review next week, a result on Friday) starts its own reminder, with Undo.
    const role = /^(the )?(doctor|dr\.?|hospital|clinic|physio|nurse|teacher|office|bank)$/i;
    const found = out.resolved || kind ? [] : await extractFollowups(this.env, said, Date.now(), this.theirTz).catch(() => []);
    const more: Followup[] = [];
    for (const f of found) {
      // "She", "her", "he": in a reply about Ajji that is Ajji, not a second person called Her.
      const same = role.test(f.person) || /^(she|her|he|him|his|they|them)$/i.test(f.person.trim()) || f.person.toLowerCase() === t.person.toLowerCase();
      if (same) {
        if (parseYmd(f.event_date) && f.date_phrase && !vagueDay(f.date_phrase)) more.push({ ...f, person: t.person, relation: t.relation });
      } else if (parseYmd(f.event_date) || ((await worthCheckingIn(this.env, said, f)) ?? 1) >= KEEP_ABOVE) more.push(f);
    }
    // The answer set something going (new tablets, physiotherapy): one question about that, a week on.
    // Once per matter: nothing is chained onto a question that was itself chained.
    if (!t.gentle && !kind && !out.resolved && out.next_title && out.next_ask && !more.some((f) => f.person.toLowerCase() === t.person.toLowerCase())) {
      more.push({
        person: t.person, relation: t.relation as Followup["relation"], title: out.next_title, event_date: "", date_phrase: "", ask: [out.next_ask], tell: [],
        evidence: said.slice(0, 300), call_time: "", call_zone: "mine", repeat: "none", title_own: "", event_time: "", ask_own: "", gentle: true,
      });
    }
    this.closeThread(t.id);
    await this.say(esc(await this.own("noted")), undefined, msgId);
    for (const f of more) await this.keep(f, msgId, "");
    await this.scheduleNext();
  }

  // ---- demo, with an invented family ---------------------------------------

  /** The last message of the demo, after which the chat is back in the language it was in. */
  private async endDemo(t: ThreadRow): Promise<void> {
    const lang = this.langOf(t);
    this.dropThread(t.id);
    const back = this.get("lang_back");
    if (back && !this.get("lang_fixed")) this.set("lang", back);
    this.set("lang_back", null);
    await this.say(`${this.isOwner || this.open ? esc(await this.own("demoEndOpen", {}, lang)) : `${esc(await this.own("demoEnd", {}, lang))}\n${REPO}`}`);
  }

  private async onDemo(langCode = "kn-IN"): Promise<void> {
    const d = DEMOS[langCode] ?? DEMOS["kn-IN"];
    const lang = DEMOS[langCode] ? langCode : "kn-IN";
    if (!this.isOwner && this.env.PUBLIC_DEMO !== "true") return void (await this.say("A public demo is coming."));
    const today = ymd(localParts(Date.now(), this.homeTz));
    const [day, n] = (this.get("demo_count") ?? "|0").split("|");
    const count = day === today ? Number(n) + 1 : 1;
    if (count > 3 && !this.isOwner) return void (await this.say("That's three demos today. Come back tomorrow."));
    // Strangers share a daily allowance of demos, so a crowd cannot use up the owner's Sarvam calls.
    if (!this.isOwner) {
      const ok = await this.env.CHAT.get(this.env.CHAT.idFromName("global")).fetch("https://chat/demo-start").then((r) => r.status === 200, () => false);
      if (!ok) return void (await this.say("The demo has been busy today. Please try again tomorrow."));
    }
    this.set("demo_count", `${today}|${count}`);
    // The demo speaks the language picked for it, and the chat goes back to its own when the demo ends.
    // A language pinned with /language is left as it is.
    if (!this.get("lang_fixed")) {
      if (this.get("lang") && !this.get("lang_back")) this.set("lang_back", this.lang);
      this.set("lang", lang);
    }

    const now = Date.now();
    const f: Followup = {
      person: d.person,
      relation: "family",
      title: "eye appointment",
      title_own: "eye appointment",
      ask_own: d.ask,
      event_date: ymd(localParts(now, this.theirTz)),
      date_phrase: "",
      ask: ["What did the doctor say?"],
      tell: [],
      evidence: "",
      call_time: "",
      call_zone: "mine",
      repeat: "none",
    };
    const [head, imagine, soon] = await Promise.all([this.own("demoHead", {}, lang), this.own("demoImagine", {}, lang), this.own("demoSoon", {}, lang)]);
    await this.say(`<b>${esc(head)}</b>\n\n${esc(imagine)}\n<blockquote>${esc(d.memo)}</blockquote>\n${esc(soon)}`);
    // One reminder and nothing after it: a demo must never come back the next day.
    for (const old of this.rows<{ id: number }>("SELECT id FROM threads WHERE demo = 1")) this.dropThread(old.id);
    this.saveThread(f, null, [{ dueAt: now + 20_000, label: "the day itself" }], now, true, lang);
    await this.scheduleNext();
  }
}

/** The same invented memo in nineteen languages, each with the word that language uses for a grandmother. */
const DEMOS: Record<string, { person: string; memo: string; ask: string }> = {
  "kn-IN": { person: "Ajji", memo: "ಅಜ್ಜಿಗೆ ಇವತ್ತು eye appointment ಇದೆ, doctor ಏನು ಹೇಳ್ತಾರೆ ನೋಡ್ಬೇಕು.", ask: "Doctor ಏನು ಹೇಳಿದ್ರು?" },
  "hi-IN": { person: "Dadi", memo: "दादी का आज eye appointment है, देखना है doctor क्या कहते हैं।", ask: "Doctor ने क्या कहा?" },
  "ta-IN": { person: "Paatti", memo: "பாட்டிக்கு இன்னைக்கு eye appointment இருக்கு, doctor என்ன சொல்றாங்கன்னு பார்க்கணும்.", ask: "Doctor என்ன சொன்னாங்க?" },
  "te-IN": { person: "Ammamma", memo: "అమ్మమ్మకి ఈరోజు eye appointment ఉంది, doctor ఏం చెప్తారో చూడాలి.", ask: "Doctor ఏం చెప్పారు?" },
  "en-IN": { person: "Grandma", memo: "Grandma has her eye appointment today. I want to know what the doctor says.", ask: "What did the doctor say?" },
  // Written and then checked by a second reader against dictionaries and corpora; not yet read by native speakers.
  "mr-IN": { person: "Aaji", memo: "आजीची आज eye appointment आहे, बघूया doctor काय म्हणतात.", ask: "Doctor काय म्हणाले?" },
  "bn-IN": { person: "Dida", memo: "দিদার আজ eye appointment আছে, দেখি ডাক্তার কী বলেন।", ask: "ডাক্তার কী বললেন?" },
  "gu-IN": { person: "Dadi", memo: "દાદીની આજે eye appointment છે, જોઈએ doctor શું કહે છે.", ask: "Doctorએ શું કહ્યું?" },
  "pa-IN": { person: "Dadi", memo: "ਦਾਦੀ ਦੀ ਅੱਜ eye appointment ਹੈ, ਦੇਖਦੇ ਹਾਂ doctor ਕੀ ਕਹਿੰਦੇ ਨੇ।", ask: "Doctor ਨੇ ਕੀ ਕਿਹਾ?" },
  "ml-IN": { person: "Ammoomma", memo: "അമ്മൂമ്മയ്ക്ക് ഇന്ന് eye appointment ഉണ്ട്, doctor എന്താ പറയുന്നതെന്ന് നോക്കാം.", ask: "Doctor എന്താ പറഞ്ഞത്?" },
  "od-IN": { person: "Jejema", memo: "ଜେଜେମାଙ୍କର ଆଜି eye appointment ଅଛି, doctor କ'ଣ କହୁଛନ୍ତି ଦେଖିବା।", ask: "Doctor କ'ଣ କହିଲେ?" },
  "ur-IN": { person: "Dadi", memo: "دادی کی آج آنکھوں کی اپائنٹمنٹ ہے، دیکھتے ہیں ڈاکٹر کیا کہتے ہیں۔", ask: "ڈاکٹر نے کیا کہا؟" },
  "ne-IN": { person: "Hajurama", memo: "हजुरआमाको आज eye appointment छ, doctor ले के भन्नुहुन्छ हेरौँ।", ask: "Doctor ले के भन्नुभयो?" },
  "as-IN": { person: "Aita", memo: "আইতাৰ আজি eye appointment আছে, ডাক্তৰে কি কয় চাব লাগিব।", ask: "ডাক্তৰে কি ক'লে?" },
  "sa-IN": { person: "Pitamahi", memo: "अद्य पितामह्याः नेत्रपरीक्षा अस्ति, वैद्यः किं वदति इति पश्यामः।", ask: "वैद्यः किम् उक्तवान्?" },
  "kok-IN": { person: "Aaji", memo: "आजयेक आयज eye appointment आसा, दोतोर कितें म्हणटात तें पळोवया.", ask: "दोतोरांनी कितें सांगलें?" },
  "mai-IN": { person: "Nani", memo: "आइ नानीक eye appointment छनि, देखा चाही doctor की कहै छथि।", ask: "Doctor की कहलनि?" },
  "doi-IN": { person: "Dadi", memo: "दादी दी अज्ज eye appointment ऐ, दिक्खने आं doctor केह् आखदे न।", ask: "Doctor होरें केह् आखेआ?" },
  "sd-IN": { person: "Nani", memo: "नानीअ जी अॼु eye appointment आहे, ॾिसूं त doctor छा था चवनि।", ask: "Doctor छा चयो?" },
};

/**
 * The language picker for the demo. The first screen has the eleven languages Kalaji also speaks;
 * the second has the ones where a reminder arrives as text. Kashmiri, Manipuri, Bodo and Santali
 * are left out: no line in them could be checked well enough to put in front of a speaker.
 */
const DEMO_NAMES: [string, string][][] = [
  [["kn-IN", "ಕನ್ನಡ"], ["hi-IN", "हिन्दी"], ["ta-IN", "தமிழ்"], ["te-IN", "తెలుగు"], ["ml-IN", "മലയാളം"], ["mr-IN", "मराठी"], ["bn-IN", "বাংলা"], ["gu-IN", "ગુજરાતી"], ["pa-IN", "ਪੰਜਾਬੀ"], ["od-IN", "ଓଡ଼ିଆ"], ["en-IN", "English"]],
  [["ur-IN", "اردو"], ["ne-IN", "नेपाली"], ["as-IN", "অসমীয়া"], ["sa-IN", "संस्कृतम्"], ["kok-IN", "कोंकणी"], ["mai-IN", "मैथिली"], ["doi-IN", "डोगरी"], ["sd-IN", "सिन्धी"]],
];
function demoKeys(more: boolean): Button[][] {
  const names = DEMO_NAMES[more ? 1 : 0];
  const rows: Button[][] = [];
  for (let i = 0; i < names.length; i += 3) rows.push(names.slice(i, i + 3).map(([code, text]) => ({ text, callback_data: `demo:${code}` })));
  rows.push([more ? { text: "‹ Back", callback_data: "demo:first" } : { text: "More languages ›", callback_data: "demo:more" }]);
  return rows;
}

type Phrase = { en: (v: Record<string, string>) => string; kn?: (v: Record<string, string>) => string };

/** What Kalaji says. Short, and said the way a person would say it. */
const PHRASES = {
  saved: { en: (v) => `Got it. ${v.person}: ${v.title}. I'll remind you ${v.when}.`, kn: (v) => `ಸರಿ. ${v.person}: ${v.title}. ${v.when} ನೆನಪಿಸ್ತೀನಿ.` },
  savedMore: { en: (v) => `Got it. ${v.person}: ${v.title}. I'll remind you ${v.when}, and check again after.`, kn: (v) => `ಸರಿ. ${v.person}: ${v.title}. ${v.when} ನೆನಪಿಸ್ತೀನಿ, ಆಮೇಲೆ ಇನ್ನೊಂದ್ಸಲ ಕೇಳ್ತೀನಿ.` },
  whoIsIt: { en: (v) => `What's your ${v.person}'s name?`, kn: (v) => `ನಿನ್ನ ${v.person} ಹೆಸರೇನು?` },
  gotName: { en: (v) => `Thanks. ${v.person} it is.`, kn: (v) => `ಸರಿ, ${v.person}.` },
  undo: { en: () => "Undo", kn: () => "ಬೇಡ" },
  calendar: { en: () => "Add to calendar", kn: () => "Calendarಗೆ ಹಾಕು" },
  calCaption: { en: () => "Open this file to add it to your calendar. For Google Calendar, use the button.", kn: () => "ಈ file ತೆರೆದ್ರೆ ನಿನ್ನ calendarಗೆ ಸೇರುತ್ತೆ. Google Calendar ಆದ್ರೆ ಕೆಳಗಿನ button ಒತ್ತು." },
  calNothing: { en: () => "That one is no longer open, so there's nothing to add.", kn: () => "ಅದು ಈಗ ಇಲ್ಲ, calendarಗೆ ಹಾಕೋಕೆ ಏನೂ ಇಲ್ಲ." },
  openChat: { en: (v) => `Open ${v.person} on Telegram`, kn: (v) => `Telegramನಲ್ಲಿ ${v.person}` },
  openWa: { en: (v) => `Open ${v.person} on WhatsApp`, kn: (v) => `WhatsAppನಲ್ಲಿ ${v.person}` },
  linkedWa: { en: (v) => `Done. Reminders about ${v.person} will now have a button that opens your WhatsApp chat with them. The call button is at the top of that chat.`, kn: (v) => `ಆಯ್ತು. ಇನ್ಮೇಲೆ ${v.person} ಬಗ್ಗೆ ನೆನಪಿಸುವಾಗ ಅವರ WhatsApp chat ತೆರೆಯೋ button ಇರುತ್ತೆ. Call button ಆ chat ಮೇಲ್ಗಡೆ ಇದೆ.` },
  badNumber: { en: () => "I couldn't read that as a phone number. Send it with the country code, like +91 98765 43210.", kn: () => "ಆ number ಸರಿಯಾಗಿ ಗೊತ್ತಾಗ್ಲಿಲ್ಲ. Country code ಜೊತೆ ಕಳಿಸು: +91 98765 43210." },
  linkAsk: { en: (v) => `Who is ${v.person} on Telegram? Tap the button below and pick them. I only see the one contact you choose.\n\nFor a WhatsApp button instead, send me ${v.person}'s number with the country code, like +91 98765 43210, or share their contact card.`, kn: (v) => `Telegramನಲ್ಲಿ ${v.person} ಯಾರು? ಕೆಳಗಿನ button ಒತ್ತಿ ಆರಿಸು. ನೀನು ಆರಿಸಿದ ಒಬ್ಬರನ್ನ ಮಾತ್ರ ನಾನು ನೋಡ್ತೀನಿ.\n\nWhatsApp button ಬೇಕಂದ್ರೆ ${v.person} number ಕಳಿಸು, country code ಜೊತೆ: +91 98765 43210. ಇಲ್ಲಾ ಅವರ contact card share ಮಾಡು.` },
  linkPick: { en: (v) => `Choose ${v.person}`, kn: (v) => `${v.person} ಆರಿಸು` },
  linked: { en: (v) => `Done. Reminders about ${v.person} will now have a button that opens your chat with them, ready to call.`, kn: (v) => `ಆಯ್ತು. ಇನ್ಮೇಲೆ ${v.person} ಬಗ್ಗೆ ನೆನಪಿಸುವಾಗ ಅವರ chat ತೆರೆಯೋ button ಇರುತ್ತೆ, ಅಲ್ಲಿಂದ call ಮಾಡಬಹುದು.` },
  unlinked: { en: (v) => `Okay, ${v.person} is no longer linked.`, kn: (v) => `ಸರಿ, ${v.person} link ತೆಗೆದೆ.` },
  linkHow: { en: () => "To put a call button on someone's reminders, link them to their Telegram account or their WhatsApp number:", kn: () => "ಯಾರದಾದ್ರೂ ನೆನಪಿಗೆ call button ಬೇಕಂದ್ರೆ, ಅವರ Telegram account ಅಥವಾ WhatsApp number link ಮಾಡು:" },
  change: { en: () => "Change", kn: () => "ಬದಲಾಯಿಸು" },
  removed: { en: () => "Okay, removed.", kn: () => "ಸರಿ, ತೆಗೆದೆ." },
  whatChange: { en: () => "What should I change? Say it or type it.", kn: () => "ಏನು ಬದಲಾಯಿಸ್ಲಿ? ಹೇಳು, ಇಲ್ಲಾ type ಮಾಡು." },
  nothing: { en: () => "I didn't find anything to remind you about in that.", kn: () => "ಇದರಲ್ಲಿ ನೆನಪಿಸೋಕೆ ಏನೂ ಸಿಗಲಿಲ್ಲ." },
  calling: { en: () => "Call now", kn: () => "Call ಮಾಡ್ತೀನಿ" },
  send: { en: () => "Send a message", kn: () => "Message ಕಳಿಸ್ತೀನಿ" },
  later: { en: () => "Later", kn: () => "ಆಮೇಲೆ" },
  skip: { en: () => "Skip", kn: () => "ಬಿಡು" },
  callReply: { en: (v) => `Go on, call ${v.person}. I'll ask you how it went in a bit.`, kn: () => "ಸರಿ, call ಮಾಡು. ಸ್ವಲ್ಪ ಹೊತ್ತಾದ ಮೇಲೆ ಹೇಗಾಯ್ತು ಅಂತ ಕೇಳ್ತೀನಿ." },
  laterReply: { en: (v) => `Okay, I'll remind you again ${v.when}.`, kn: (v) => `ಸರಿ, ${v.when} ಮತ್ತೆ ನೆನಪಿಸ್ತೀನಿ.` },
  // For languages with no hand-written sentence: the day and time go on the next line, untranslated.
  againAt: { en: () => "Okay, I'll remind you again.", kn: () => "ಸರಿ, ಮತ್ತೆ ನೆನಪಿಸ್ತೀನಿ." },
  how: { en: (v) => `How did it go with ${v.person}?`, kn: (v) => `${v.person} ಜೊತೆ ಹೇಗಾಯ್ತು?` },
  allGood: { en: () => "All good", kn: () => "ಎಲ್ಲಾ ಚೆನ್ನಾಗಿದೆ" },
  nothingNew: { en: () => "Nothing new yet", kn: () => "ಇನ್ನೂ ಗೊತ್ತಿಲ್ಲ" },
  done: { en: (v) => `Good to hear. I'm done with this one for ${v.person}.`, kn: () => "ಒಳ್ಳೇದಾಯ್ತು. ಇದು ಮುಗೀತು." },
  settled: { en: () => "That sounds settled, so I won't remind you again.", kn: () => "ಇದು ಮುಗಿದ ಹಾಗಿದೆ, ಇನ್ನು ನೆನಪಿಸಲ್ಲ." },
  again: { en: (v) => `I'll remind you about ${v.person} again ${v.when}.`, kn: (v) => `${v.person} ಬಗ್ಗೆ ${v.when} ಮತ್ತೆ ನೆನಪಿಸ್ತೀನಿ.` },
  last: { en: (v) => `Okay. That was my last reminder about ${v.person}.`, kn: (v) => `ಸರಿ. ${v.person} ಬಗ್ಗೆ ಇನ್ನು ನೆನಪಿಸಲ್ಲ.` },
  waiting: { en: (v) => `Okay. Tell me when you hear from ${v.person}.`, kn: (v) => `ಸರಿ. ${v.person} ಏನಾದ್ರೂ ಹೇಳಿದ್ರೆ ನನಗೆ ಹೇಳು.` },
  demoHead: { en: () => "Demo, with an invented family.", kn: () => "Demo. ಇದು ಕಲ್ಪನೆಯ ಕುಟುಂಬ." },
  demoImagine: { en: () => "Imagine you sent this voice note this morning:", kn: () => "ಇವತ್ತು ಬೆಳಗ್ಗೆ ನೀನು ಈ voice note ಕಳಿಸಿದ್ದೆ ಅಂದ್ಕೋ:" },
  demoSoon: { en: () => "The appointment is over by now. Your reminder arrives in about twenty seconds.", kn: () => "ಈಗ appointment ಮುಗಿದಿರುತ್ತೆ. ಇಪ್ಪತ್ತು seconds ಒಳಗೆ reminder ಬರುತ್ತೆ." },
  savedMany: { en: () => "Got it. I'll remind you:", kn: () => "ಸರಿ, ನೆನಪಿಸ್ತೀನಿ:" },
  movedFrom: { en: (v) => `This was down for ${v.when}. Changed.` },
  removedOne: { en: (v) => `Okay, removed ${v.person}: ${v.title}.`, kn: (v) => `ಸರಿ, ತೆಗೆದೆ. ${v.person}: ${v.title}.` },
  via: { en: (v) => `${v.who} told you this. The question won't mention ${v.who}.` },
  heard: { en: () => "What I heard:", kn: () => "ನಾನು ಕೇಳಿಸಿಕೊಂಡಿದ್ದು:" },
  jotted: { en: () => "Noted, no reminder:", kn: () => "ಬರ್ಕೊಂಡೆ, reminder ಇಲ್ಲ:" },
  demoEndOpen: { en: () => "That is the whole loop: you tell it once, it tells you what to ask, and it asks you how it went. Now try it with your own family: send me a voice note about someone.", kn: () => "ಇಷ್ಟೇ: ಒಂದ್ಸಲ ಹೇಳು, ನೆನಪಿಸುತ್ತೆ, ಹೇಗಾಯ್ತು ಅಂತ ಕೇಳುತ್ತೆ. ಈಗ ನಿನ್ನ ಮನೆಯವರ ಬಗ್ಗೆ ಒಂದು voice note ಕಳಿಸು." },
  demoEnd: { en: () => "That is the whole loop: tell it once, get reminded, say how it went. This bot only runs the demo. To use Kalaji with your own family, run your own copy:", kn: () => "ಇಷ್ಟೇ: ಒಂದ್ಸಲ ಹೇಳು, ನೆನಪಿಸುತ್ತೆ, ಹೇಗಾಯ್ತು ಅಂತ ಕೇಳುತ್ತೆ. ಈ bot ಬರೀ demo. ನಿನ್ನ ಮನೆಯವರಿಗೋಸ್ಕರ ಬಳಸೋಕೆ, ನಿನ್ನದೇ copy run ಮಾಡು:" },
  noted: { en: () => "Noted.", kn: () => "ಸರಿ, ನೆನಪಿಟ್ಟುಕೊಂಡೆ." },
  whoSent: { en: () => "Who sent you this?", kn: () => "ಇದನ್ನ ಯಾರು ಕಳಿಸಿದ್ದು?" },
  everyYear: { en: () => "Every year", kn: () => "ಪ್ರತಿ ವರ್ಷ" },
  everyMonth: { en: () => "Every month", kn: () => "ಪ್ರತಿ ತಿಂಗಳು" },
  everyWeek: { en: () => "Every week", kn: () => "ಪ್ರತಿ ವಾರ" },
  // How a reminder opens. In Kannada the name and the matter are kept apart from the sentence,
  // so no case ending has to be glued onto a name.
  openToday: { en: (v) => `Today is ${v.person}'s ${v.title}.`, kn: (v) => `${v.person}: ${v.title}. ಇವತ್ತೇ.` },
  openYesterday: { en: (v) => `${v.person}'s ${v.title} was yesterday.`, kn: (v) => `${v.person}: ${v.title}. ನಿನ್ನೆ ಇತ್ತು.` },
  openDays: { en: (v) => `It has been a few days since ${v.person}'s ${v.title}.`, kn: (v) => `${v.person}: ${v.title}. ಕೆಲವು ದಿನ ಆಯ್ತು.` },
  openWeek: { en: (v) => `It has been a week since ${v.person}'s ${v.title}.`, kn: (v) => `${v.person}: ${v.title}. ಒಂದು ವಾರ ಆಯ್ತು.` },
  openSoon: { en: (v) => `${v.person}'s ${v.title} is coming up.`, kn: (v) => `${v.person}: ${v.title}. ಹತ್ತಿರ ಬಂತು.` },
  paySoon: { en: (v) => `${v.person}'s ${v.title} is due in a few days.` },
  payTomorrow: { en: (v) => `${v.person}'s ${v.title} is due tomorrow.` },
  payToday: { en: (v) => `${v.person}'s ${v.title} is due today.` },
  payYesterday: { en: (v) => `${v.person}'s ${v.title} was due yesterday.` },
  payLate: { en: (v) => `${v.person}'s ${v.title} was due a few days ago.` },
  stockSoon: { en: (v) => `${v.person}'s ${v.title} will run out in a few days.` },
  stockOut: { en: (v) => `${v.person}'s ${v.title} may have run out.` },
  payNote: { en: (v) => `Due ${v.day}. I'll ask before then, and again on the day.` },
  stockNote: { en: (v) => `That lasts until about ${v.day}. I'll ask before it runs out.` },
  handledBy: { en: (v) => `${v.who} is taking care of it.` },
  handlerNote: { en: (v) => `${v.who} is taking care of it, so the question will be for ${v.who}.` },
  monthTitle: { en: () => "This month at home" },
  monthAhead: { en: () => "The month ahead at home" },
  monthNone: { en: () => "Nothing falls due at home this month that I know of." },
  docTomorrow: { en: (v) => `${v.person}'s ${v.title} is tomorrow.` },
  docTell: { en: () => "Worth telling the doctor, from what you noted:" },
  whoseMeds: { en: () => "Whose medicines are these?" },
  medsTitle: { en: (v) => `${v.person}'s medicines, as printed` },
  medUntil: { en: (v) => `lasts until about ${v.day}` },
  medNoDose: { en: () => "no dose printed, so I can't count the days" },
  medOver: { en: () => "should have finished by now" },
  asPhoto: { en: () => "Please send that as a photo, not as a file." },
  cantRead: { en: () => "I couldn't read any words in that picture. Could you send a clearer one?" },
  notBill: { en: () => "From a photo I only read bills and medicine lists. Tell me about this one in a voice note." },
  billNoDay: { en: (v) => `That looks like a ${v.title}, but I can't find the day it is due. Tell me the day and I'll remind you.` },
  whoseBill: { en: (v) => `Whose ${v.title} is this?` },
  billIs: { en: (v) => `${v.person}'s ${v.title} is ${v.amount}, due ${v.day}.` },
  billIsNoSum: { en: (v) => `${v.person}'s ${v.title} is due ${v.day}.` },
  openCall: { en: (v) => `You wanted to check in with ${v.person} about ${v.title}.`, kn: (v) => `${v.person}: ${v.title}. ಕೇಳ್ಬೇಕು ಅಂದಿದ್ದೆ.` },
  weekFirst: { en: () => "If you ask about one thing this week:" },
  weekTitle: { en: () => "Your week", kn: () => "ಈ ವಾರ" },
  weekHeard: { en: () => "This week you heard", kn: () => "ಈ ವಾರ ಕೇಳಿದ್ದು" },
  weekComing: { en: () => "Coming up", kn: () => "ಮುಂದೆ" },
  weekQuiet: { en: () => "It has been a while", kn: () => "ತುಂಬಾ ದಿನ ಆಯ್ತು" },
  weekNone: { en: () => "Nothing to report this week.", kn: () => "ಈ ವಾರ ಹೇಳೋಕೆ ಏನೂ ಇಲ್ಲ." },
  lastTime: { en: () => "Last time", kn: () => "ಹೋದ ಸಲ" },
  nothingOpen: { en: () => "Nothing open right now.", kn: () => "ಈಗ ಏನೂ ಬಾಕಿ ಇಲ್ಲ." },
  nothingAbout: { en: (v) => `I have nothing saved about ${v.person} yet.`, kn: (v) => `${v.person} ಬಗ್ಗೆ ಇನ್ನೂ ಏನೂ ಇಲ್ಲ.` },
  nobody: { en: () => "Nobody yet. Send a voice note about someone and they'll appear here.", kn: () => "ಇನ್ನೂ ಯಾರೂ ಇಲ್ಲ. ಯಾರ ಬಗ್ಗೆಯಾದ್ರೂ ಒಂದು voice note ಕಳಿಸು." },
  briefHint: { en: () => "Before a call, send “calling Amma”.", kn: () => "Call ಮಾಡೋ ಮುಂಚೆ “Amma ಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ” ಅಂತ ಕಳಿಸು." },
} satisfies Record<string, Phrase>;

/** Words that say what someone is to the speaker without saying who they are. */
const NAMELESS = /^(my )?(friend|colleague|co-?worker|neighbou?r|boss|manager|cousin|classmate|roommate|flatmate|teacher|someone)$/i;

/** A typed message that reads as a question put to Kalaji. */
const ASKING = /^(where|how|why|what|when|which|who|can|could|do|does|did|is|are|will)\b|\?$/i;

/** Put in front of a passed-on message so the model knows whose words they are. */
function passedNote(who: string): string {
  return `[This message was sent to the speaker by ${who}. The words below are ${who}'s own.]\n`;
}

const REPO = "https://github.com/shivaswaroop40/kalaji";
/** What a guest is told once, before their first note: where they are taken to be, the day's limit, and what is kept. */
function guestWelcome(env: Env): string {
  return [
    "<b>ಕಾಳಜಿ · Kalaji</b>",
    "",
    "After a call home, send me a voice note about someone in the family, the way you speak at home. On the day I'll tell you what to ask, and later I'll ask you how it went.",
    "",
    "I'm taking it that you are in India. If not, tell me where: <code>/city Stockholm</code>",
    "",
    `This runs on one person's hackathon credits, so it is ${Number(env.GUEST_MEMO_CAP || "8")} notes a day. I keep what you tell me as text, never your audio, and /forget deletes all of it.`,
    "",
    "/demo shows it with an invented family. /help lists the rest.",
  ].join("\n");
}

/** "Appa, has the bill been paid?": an English question that follows a name starts small. */
function afterName(question: string): string {
  return /^(How|Has|Have|Had|Did|Do|Does|Is|Are|Was|Were|What|When|Where|Which|Who|Why|Will|Would|Can|Could|Should|Any)\s/.test(question) ? question[0].toLowerCase() + question.slice(1) : question;
}

/** A matter that is a visit to a doctor: the day before it, what was noted about the person is worth saying to them. */
const DOCTOR = /doctor|check-?up|appointment|hospital|clinic|consultation|scan|cardiolog|ortho|physio|dentist|eye test|review visit|specialist/i;

function kindOf(t: { kind?: string | null }): Followup["kind"] {
  return t.kind === "pay" || t.kind === "stock" ? t.kind : undefined;
}

/** What a guest is told with the list: where they are taken to be, and the day's allowance. */
function guestTerms(env: Env): string {
  return `I'm taking it that you are in India. If not: <code>/city Stockholm</code>\nThis runs on one person's hackathon credits, so it is ${Number(env.GUEST_MEMO_CAP || "8")} notes a day.`;
}

const DEMO_ONLY = `This bot only runs a demo for now. Send /demo to see it.\n\nTo use Kalaji with your own family, run your own copy: ${REPO}`;

/** Everything Kalaji does and every command it takes. Sent on /start and /help. The Sunday message goes to the owner only. */
function help(owner: boolean): string {
  return [
    "<b>ಕಾಳಜಿ · Kalaji</b>",
    "Tell me about someone once. I'll remind you to ask, and later I'll ask you how it went.",
    "",
    "<b>Tell me</b>",
    "🎙 A voice note or a typed message, in your own language. Several people in one note is fine.",
    "↪ Or forward me a message someone sent you.",
    "🌱 Good news counts: “Thatha has started a garden” gets one question a week later.",
    "💊 “Ajji has ten BP tablets left, one every night”: I count the days and ask before they run out.",
    "🧾 A bill or a premium: tell me when it is due, or send a photo of the bill. I ask three days before, and on the day.",
    "📷 A photo of a printed prescription or a pharmacy bill: I list the medicines and ask before each one runs out.",
    "🤝 “Akka said she'll pay Appa's premium”: the question I give you is for Akka.",
    "🩺 The day before a doctor's visit: what you noted about them these weeks that the doctor should hear.",
    "🤫 “Akka said Appa skipped his check-up” is kept under Appa. The question won't mention Akka.",
    "",
    "<b>What I do</b>",
    "• On the day: a spoken reminder with the question to ask, and buttons to call, message, put it off or skip.",
    "• After: I ask how it went and keep your answer. If it starts something new, I ask about that once, a week later.",
    "• Birthdays and anything that repeats come round again.",
    owner
      ? "• Sunday morning: your week, the one thing to ask about first, and who has gone quiet."
      : "• /week: your week, the one thing to ask about first, and who has gone quiet.",
    "",
    "<b>Say it</b>",
    "“calling Amma” · what to ask before a call, and what she said last time",
    "“it moved to Tuesday”, “at 6 pm” · fixes what I saved. So do Change and Undo under it.",
    "“tomorrow evening” to a reminder · puts it off until then",
    "A question about how I work · I'll answer it",
    "",
    "<b>Commands</b>",
    "/people · everyone I'm keeping track of",
    "/threads · what is still open",
    "/week · this week at a glance",
    "/month · what falls due at home this month",
    "/brief Amma · the same as “calling Amma”",
    "/link Amma · a Telegram or WhatsApp button on Amma's reminders",
    "/unlink Amma · take it off again",
    "/city Stockholm · where you are",
    "/theircity Mysuru · where they are",
    "/language · the languages I know, or keep me in one. /language auto follows you again.",
    "/demo · try it with an invented family",
    "/forget · delete everything",
    "/help · this list",
    "",
    "<i>I keep the text of what you say, never your audio or a photo. I can't make, join or record a call, and I never contact your family.</i>",
  ].join("\n");
}
