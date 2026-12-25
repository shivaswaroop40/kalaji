// Every call to Sarvam lives here. Five products, each with one visible job:
//   saaras:v4      speech-to-text   hears the memo (Kannada, English, or both)
//   sarvam-105b    chat             pulls out who, what and when
//   sarvam-prism   judgement        decides what is worth a check-in
//   mayura:v1      translation      puts the question into their language
//   bulbul         text-to-speech   speaks the nudge

import type { Env } from "./env";
import { splitOgg, isOgg } from "./ogg";
import { calendarLines, settleDate } from "./time";

const BASE = "https://api.sarvam.ai";

/** Thrown when the whole deployment has used up its Sarvam calls for the day. */
export class OverBudget extends Error {}

/**
 * Every call to Sarvam is counted against one daily total, kept by the store named "global",
 * so no person and no crowd can run up the bill. If the counter cannot be reached the call goes ahead.
 */
async function charge(env: Env): Promise<void> {
  let res: Response;
  try {
    res = await env.CHAT.get(env.CHAT.idFromName("global")).fetch("https://chat/spend");
  } catch {
    return;
  }
  if (res.status === 429) throw new OverBudget("Kalaji has used its Sarvam calls for today");
}

async function postJson<T>(env: Env, path: string, body: unknown): Promise<T> {
  await charge(env);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "api-subscription-key": env.SARVAM_API_KEY, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Sarvam ${path} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

// ---- Saaras: speech to text ------------------------------------------------

export const LANGUAGES: Record<string, string> = {
  "kn-IN": "Kannada", "hi-IN": "Hindi", "ta-IN": "Tamil", "te-IN": "Telugu", "ml-IN": "Malayalam", "mr-IN": "Marathi",
  "bn-IN": "Bengali", "gu-IN": "Gujarati", "pa-IN": "Punjabi", "od-IN": "Odia", "en-IN": "English",
};

/**
 * Transcribe a Telegram voice note and report which language it was in.
 * Long notes are split, because one request takes at most 30 seconds.
 */
/** A transcript that is mostly dots and stray marks: the model heard speech but wrote nothing down. */
export function degenerate(text: string): boolean {
  // Vowel signs and digits count as writing too: in Kannada or Hindi half the characters are marks, not letters.
  const letters = (text.match(/[\p{L}\p{M}\p{N}]/gu) ?? []).length;
  return letters < text.length * 0.5 || (text.match(/\.{3}|…/g) ?? []).length >= 5;
}

async function listen(env: Env, chunk: Uint8Array, mode: "codemix" | "transcribe" | "translate"): Promise<{ text: string; lang: string | null; sure: number | null }> {
  const form = new FormData();
  form.append("file", new Blob([chunk], { type: "audio/ogg" }), "memo.ogg");
  form.append("model", "saaras:v4");
  form.append("mode", mode);
  form.append("language_code", "unknown");
  await charge(env);
  const res = await fetch(BASE + "/speech-to-text", {
    method: "POST",
    headers: { "api-subscription-key": env.SARVAM_API_KEY },
    body: form,
  });
  if (!res.ok) throw new Error(`Sarvam speech-to-text returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { transcript?: string; language_code?: string; language_probability?: number | null };
  return {
    text: (data.transcript ?? "").trim(),
    lang: data.language_code && LANGUAGES[data.language_code] ? data.language_code : null,
    sure: typeof data.language_probability === "number" ? data.language_probability : null,
  };
}

/**
 * Speech to text. `english` is set when the speaker moved between several languages in one note:
 * Saaras writes a note in one language, so the parts in the others come out garbled, and its
 * English rendering of the same audio is kept alongside to recover them.
 */
export async function transcribe(env: Env, audio: Uint8Array): Promise<{ text: string; lang: string | null; english: string }> {
  const chunks = isOgg(audio) ? splitOgg(audio, 28) : [audio];
  const parts: string[] = [];
  const english: string[] = [];
  let lang: string | null = null;
  let unsure = false;
  for (const chunk of chunks) {
    let heard = await listen(env, chunk, "codemix");
    // Some English-heavy notes come back from codemix as rows of dots; plain transcription reads them fine.
    if (heard.text && degenerate(heard.text)) heard = await listen(env, chunk, "transcribe");
    if (heard.text && degenerate(heard.text)) heard = { ...heard, text: "" };
    if (heard.text) parts.push(heard.text);
    if (!lang && heard.lang) lang = heard.lang;
    if (heard.sure !== null && heard.sure < 0.85) unsure = true;
  }
  if (unsure) {
    for (const chunk of chunks) {
      const second = await listen(env, chunk, "translate").catch(() => null);
      if (second?.text && !degenerate(second.text)) english.push(second.text);
    }
  }
  return { text: parts.join(" ").trim(), lang, english: english.join(" ").trim() };
}

/** Which language a typed message is in. Null if Sarvam cannot say. */
export async function detectLanguage(env: Env, text: string): Promise<string | null> {
  try {
    const data = await postJson<{ language_code?: string }>(env, "/text-lid", { input: text.slice(0, 500) });
    return data.language_code && LANGUAGES[data.language_code] ? data.language_code : null;
  } catch {
    return null;
  }
}

// ---- Sarvam 105B: structured extraction -----------------------------------

export interface Followup {
  person: string;
  relation: "family" | "friend" | "other";
  title: string;
  event_date: string; // YYYY-MM-DD in the other person's time zone, or ""
  date_phrase: string;
  ask: string[];
  tell: string[];
  evidence: string;
  call_time: string; // "HH:MM" if the speaker said when they want to call, else ""
  call_zone: "mine" | "theirs";
  repeat: "none" | "weekly" | "monthly" | "yearly";
  /** The matter in the speaker's own words and script ("ಕಾಲು ನೋವು", "interview"), for saying back to them. */
  title_own?: string;
  /** The question as the speaker would put it to that person, in the language of the memo. */
  ask_own?: string;
  /** "HH:MM" on the other person's clock when the matter itself happens, if the memo said. */
  event_time?: string;
}

interface ChatResponse {
  choices: Array<{ message: { content?: string; tool_calls?: Array<{ function: { name: string; arguments: string } }> } }>;
}

async function callTool<T>(env: Env, system: string, user: string, name: string, description: string, parameters: object): Promise<T> {
  // Now and then the model answers in prose instead of calling the tool. One more try settles it.
  for (let attempt = 0; ; attempt++) {
    const data = await postJson<ChatResponse>(env, "/v2/chat/completions", {
      model: "sarvam-105b",
      reasoning_effort: "none",
      temperature: attempt === 0 ? 0.2 : 0.4,
      max_tokens: 1500,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      tools: [{ type: "function", function: { name, description, parameters } }],
      tool_choice: { type: "function", function: { name } },
    });
    const call = data.choices[0]?.message.tool_calls?.[0];
    try {
      if (call) return JSON.parse(call.function.arguments) as T;
    } catch {
      // Arguments that are not JSON count as no answer.
    }
    if (attempt >= 1) throw new Error("sarvam-105b returned no tool call");
  }
}

/**
 * The matter must come from the memo. If none of the words the model says the speaker used
 * are in what the speaker said, the entry was made up and is dropped.
 */
export function grounded(titleOwn: string, transcript: string): boolean {
  const words = titleOwn.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 3);
  if (words.length === 0) return true;
  const memo = transcript.toLowerCase();
  // A stem is enough: ಕಣ್ಣಿನ and ಕಣ್ಣು are the same word with different endings.
  return words.some((w) => memo.includes(w.slice(0, Math.max(3, w.length - 2))));
}

/** "snehita" becomes "Snehita": a name always starts with a capital. */
export function tidyName(name: string): string {
  const n = name.trim();
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/** "Job Interview" becomes "job interview", so titles all look alike; "switching to Airtel" is left alone. */
export function tidyTitle(title: string): string {
  const t = title.trim();
  const words = t.split(/\s+/);
  return words.every((w) => /^[A-Z][a-z]+$/.test(w)) ? t.toLowerCase() : t;
}

const HEALTH = /operation|surgery|pain|fever|recover|injur|illness|sick|unwell|fracture|infection/i;

const DAY_WORDS = /^(today|tomorrow|yesterday|ಇವತ್ತು|ನಾಳೆ|ನಿನ್ನೆ|ಆಯ್ತು|आज|कल)$/i;
const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/i;

/** "January 14ಕ್ಕೆ birthday" names the matter and the day; only the matter is wanted. */
export function withoutDate(titleOwn: string): string {
  const words = titleOwn.trim().split(/\s+/).filter((w) => !/\d/.test(w) && !MONTHS.test(w) && !DAY_WORDS.test(w));
  // More than four words is a sentence, not a name for the matter: better none than that.
  return words.length > 4 ? "" : words.join(" ");
}

const SCRIPTS: Record<string, RegExp> = {
  "hi-IN": /[\u0900-\u097f]/, "mr-IN": /[\u0900-\u097f]/, "bn-IN": /[\u0980-\u09ff]/, "pa-IN": /[\u0a00-\u0a7f]/, "gu-IN": /[\u0a80-\u0aff]/,
  "od-IN": /[\u0b00-\u0b7f]/, "ta-IN": /[\u0b80-\u0bff]/, "te-IN": /[\u0c00-\u0c7f]/, "kn-IN": /[\u0c80-\u0cff]/, "ml-IN": /[\u0d00-\u0d7f]/,
};

/** True if every Indian-script letter in the text belongs to the script of that language. */
export function inScriptOf(text: string, lang: string): boolean {
  if (lang === "en-IN") return !/[\u0900-\u0d7f]/.test(text);
  const own = SCRIPTS[lang];
  if (!own) return false;
  return [...text].every((ch) => !/[\u0900-\u0d7f]/.test(ch) || own.test(ch));
}

/** News about someone that needs no reminder: "Thatha is fine". Kept so it can be said back before a call. */
/**
 * The person must be in the memo. The model gives the word as the speaker said it; if neither
 * that word nor the Latin name is in what was said, the person was made up.
 */
export function named(entry: { person?: unknown; person_own?: unknown }, transcript: string): boolean {
  const memo = transcript.toLowerCase();
  const own = typeof entry.person_own === "string" ? entry.person_own.trim().toLowerCase() : "";
  const latin = typeof entry.person === "string" ? entry.person.trim().toLowerCase() : "";
  // The ending changes with the sentence (ಅಜ್ಜಿ, ಅಜ್ಜಿದು, ಅಜ್ಜಿಗೆ), so the word is also tried without its last letters.
  // A match that stops just before a vowel sign is a different word: ಅಜ್ಜ is not in ಅಜ್ಜಿದು.
  const vowelSign = /[\u093e-\u094c\u0bbe-\u0bcc\u0c3e-\u0c4c\u0cbe-\u0ccc\u0d3e-\u0d4c]/;
  const found = (word: string): boolean => {
    for (let at = memo.indexOf(word); at >= 0; at = memo.indexOf(word, at + 1)) {
      if (!vowelSign.test(memo.charAt(at + word.length))) return true;
    }
    return false;
  };
  if (own.length >= 2 && (found(own) || (own.length >= 6 && found(own.slice(0, -2))))) return true;
  return latin.length >= 3 && memo.includes(latin);
}

export interface News {
  person: string;
  text: string;
}

export async function extractFollowups(env: Env, transcript: string, nowMs: number, theirTz: string): Promise<Followup[]> {
  return (await readMemo(env, transcript, nowMs, theirTz)).followups;
}

export async function readMemo(env: Env, transcript: string, nowMs: number, theirTz: string): Promise<{ followups: Followup[]; news: News[] }> {
  const system = [
    "You read a short voice memo someone recorded about people they care about (family, friends, colleagues) who live far away.",
    "The memo may be in any Indian language, English, or a mix. Find the things worth checking in about later, one entry per person and matter.",
    "Rules:",
    "- Use only what the memo says. Never add facts, outcomes or feelings.",
    "- person: the name or kinship word the speaker used, ALWAYS written in Latin letters and in its plain form with no case ending. ತಾತಂಗೆ becomes Thatha, ಅಮ್ಮನಿಗೆ becomes Amma, ಚಿಕ್ಕಮ್ಮ becomes Chikkamma, ಅಜ್ಜಿದು and ಅಜ್ಜಿಗೆ become Ajji (a grandmother, never Ajja), ಅಜ್ಜನಿಗೆ becomes Ajja, दादी को becomes Dadi. Never output Indian script here.",
    "- person_own: that same name or kinship word exactly as it appears in the memo, in the memo's own script and with whatever ending it has there (ಅಜ್ಜಿದು, ಅಮ್ಮಂದು, Rohan, दादी). Every person must be someone the memo actually mentions: never add a relative the memo does not name.",
    "- A sentence with no new name continues about the person just mentioned: 'Amma had her operation, so they said she can start work in a few days' is all about Amma, and is ONE entry, not two.",
    "- title: two to four English words naming the matter as a noun phrase (eye appointment, job interview, leg pain, switching to Airtel). Not a sentence.",
    "- title_own: the same matter in two to four of the speaker's own words, in the language and script they used, keeping any English words they mixed in (ಕಾಲು ನೋವು, interview, test results, आँख का operation). Never put the person or the date in it.",
    "- If the matter has already happened (yesterday, last Monday, ನಿನ್ನೆ, कल when it means yesterday), event_date is an empty string: the calendar holds only today and the days ahead.",
    "- event_date: the date the matter happens, as YYYY-MM-DD, taken from the calendar below. Empty string if the memo gives no day.",
    "- date_phrase: the speaker's own words for the day (Thursday, ನಾಳೆ), or empty.",
    "- ask: exactly one short, plain English question the speaker would naturally put to that person afterwards, addressed as 'you'. Ask about the thing itself and nothing else: 'How did the interview go?', 'What did the doctor say?', 'Did you switch to Airtel?'. When the matter is someone's health or recovery, 'How are you feeling?' is the right question. Otherwise do not ask about feelings, plans or preparation.",
    "- ask_own: that same question as the speaker would say it to that person, in the same language and script as the memo itself (a Hindi memo gets a Hindi question, a Kannada memo a Kannada one), short and natural, keeping the English words people mix in. Use the respectful form for elders. Do not mention the day in it. For a memo in English, repeat ask. Empty if ask is empty.",
    "- A message that only says the speaker is calling, or is about to call or meet someone, has nothing to follow up: return an empty list. Never borrow a matter from the examples in these rules.",
    "- If the matter has already happened and the memo says how it went (the operation was today and went well, the interview is over), do not ask how it went: the speaker knows. The follow-up is about what comes next, and title, title_own and ask are about that: recovery after an operation ('How is the recovery going?'), the result after an interview ('Any news after the interview?'), going back to work.",
    "- Someone coming back after an illness, an operation or a journey, starting something new, or waiting for a result is worth a follow-up even if the speaker does not say so.",
    "- 'This evening', 'today', ಸಂಜೆ, ಇವತ್ತು, आज and the like mean the date marked (today) in the calendar below, even if that hour has already passed. Only 'tomorrow', ನಾಳೆ, कल mean the date marked (tomorrow).",
    "- A weekday name (Monday, ಗುರುವಾರ, शुक्रवार) means the first date with that weekday in the calendar below, counting from today. Never skip a week.",
    "- One matter per entry, named by its main noun: 'leg pain', not 'leg pain and doctor visit'; 'switching to Airtel', not 'Tata Sky not working and switching to Airtel'.",
    "- tell: things the speaker said they want to tell or do for that person. Often empty.",
    "- evidence: the exact words from the memo this entry rests on, copied verbatim.",
    "- event_time: the time of day the matter itself happens, if the memo gives one, as 24-hour HH:MM on that person's clock. 'ten in the morning' is 10:00. A part of the day counts: morning, ಬೆಳಗ್ಗೆ, सुबह is 09:00; afternoon, ಮಧ್ಯಾಹ್ನ, दोपहर is 14:00; evening, ಸಂಜೆ, शाम is 18:00; night, ರಾತ್ರಿ, रात is 20:00. Empty string if the memo gives none.",
    "- call_time: ONLY if the speaker says at what time they themselves want to call or check in (for example 'I will call around 2 my time'), that time as 24-hour HH:MM, reading a bare hour as daytime (2 means 14:00). The time of an appointment or event is never call_time. Empty string otherwise.",
    "- call_zone: 'mine' if that time is on the speaker's own clock, which is the default, or 'theirs' if it is on the other person's clock.",
    "- The person is whoever the matter is about. If the speaker talked to Amma about Amma's own doctor visit, the person is Amma.",
    "- repeat: 'yearly' for a birthday or anniversary; 'monthly' or 'weekly' only if the speaker says it happens every month or every week. 'Next month' or 'next week' is a single date, so repeat is 'none'. Otherwise 'none'.",
    "- If the memo ends with a note in square brackets giving the same thing in English, the speaker moved between several languages and the transcript above it is garbled in places. Use both, and trust the English where they differ.",
    "- If the speaker says they need to talk to, call, message or email someone, that is an entry even though nothing has happened yet: person is who they must reach (a company or office counts, by its name), title is what it is about or simply 'call' or 'email', tell is what they want to say, ask is empty. If they give a time for it ('at 3 PM', 'at 8 in the morning'), that is call_time on the speaker's own clock, and the day they give is event_date.",
    "- If the memo begins with a note in square brackets saying who it is about, every entry is about that person unless the memo clearly names someone else as the one it happens to. A doctor, teacher or office that person deals with is never the person.",
    "- If the memo begins with a note in square brackets saying it was sent by someone, that sender is the person the matter is about, and 'I' or 'me' in the memo means that sender.",
    "- Leave out of followups anything that needs no follow-up, such as someone simply being fine. That goes in news instead.",
    "- news: one entry for each person the memo gives news about that needs no follow-up (someone is fine, is doing well, liked a gift). person and person_own as above. text: what the speaker said about them, in the speaker's own words and script, at most eight words, with no name in it (ಚೆನ್ನಾಗಿದ್ದಾರೆ, doing well). Never repeat in news a person's matter that is already in followups. Use only what the memo says.",
    "- If nothing needs a follow-up, followups is an empty list.",
    `Calendar where these people live (${theirTz}):`,
    calendarLines(nowMs, theirTz),
  ].join("\n");
  const out = await callTool<{ followups?: (Followup & { person_own?: string })[]; news?: (News & { person_own?: string })[] }>(env, system, transcript, "save_followups", "Save the follow-ups and the news found in the memo.", {
    type: "object",
    properties: {
      followups: {
        type: "array",
        items: {
          type: "object",
          properties: {
            person: { type: "string" },
            person_own: { type: "string" },
            relation: { type: "string", enum: ["family", "friend", "other"] },
            title: { type: "string" },
            title_own: { type: "string" },
            ask_own: { type: "string" },
            event_date: { type: "string" },
            date_phrase: { type: "string" },
            ask: { type: "array", items: { type: "string" } },
            tell: { type: "array", items: { type: "string" } },
            evidence: { type: "string" },
            event_time: { type: "string" },
            call_time: { type: "string" },
            call_zone: { type: "string", enum: ["mine", "theirs"] },
            repeat: { type: "string", enum: ["none", "weekly", "monthly", "yearly"] },
          },
          required: ["person", "person_own", "relation", "title", "title_own", "ask_own", "event_date", "date_phrase", "ask", "tell", "evidence", "event_time", "call_time", "call_zone", "repeat"],
        },
      },
      news: {
        type: "array",
        items: { type: "object", properties: { person: { type: "string" }, person_own: { type: "string" }, text: { type: "string" } }, required: ["person", "person_own", "text"] },
      },
    },
    required: ["followups", "news"],
  });
  const news = (Array.isArray(out.news) ? out.news : [])
    .filter((n) => n && typeof n.person === "string" && n.person.trim() && typeof n.text === "string" && n.text.trim() && grounded(n.text, transcript) && named(n, transcript))
    .slice(0, 6)
    .map((n) => ({ person: tidyName(n.person).slice(0, 40), text: n.text.trim().slice(0, 120) }));
  const followups: Followup[] = (out.followups ?? [])
    .filter((f) => f && typeof f.person === "string" && f.person.trim() && typeof f.title === "string" && f.title.trim())
    .filter((f) => grounded(typeof f.title_own === "string" ? f.title_own : "", transcript) && named(f, transcript))
    .slice(0, 5)
    .map((f) => ({
      person: tidyName(f.person).slice(0, 40),
      relation: ["family", "friend", "other"].includes(f.relation) ? f.relation : "other",
      title: tidyTitle(f.title).slice(0, 80),
      event_date: settleDate(typeof f.event_date === "string" ? f.event_date.trim() : "", typeof f.date_phrase === "string" ? f.date_phrase : "", nowMs, theirTz),
      date_phrase: typeof f.date_phrase === "string" ? f.date_phrase.trim() : "",
      // For someone's health there is one right question, and it is not left to the model.
      ask: HEALTH.test(f.title) ? ["How are you feeling now?"] : (Array.isArray(f.ask) ? f.ask : []).filter((s) => typeof s === "string" && s.trim()).slice(0, 1),
      tell: (Array.isArray(f.tell) ? f.tell : []).filter((s) => typeof s === "string" && s.trim()).slice(0, 3),
      evidence: typeof f.evidence === "string" ? f.evidence.trim().slice(0, 300) : "",
      call_time: typeof f.call_time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(f.call_time.trim()) ? f.call_time.trim() : "",
      call_zone: f.call_zone === "theirs" ? "theirs" : "mine",
      repeat: f.repeat === "weekly" || f.repeat === "monthly" || f.repeat === "yearly" ? f.repeat : "none",
      title_own: typeof f.title_own === "string" ? withoutDate(f.title_own).slice(0, 60) : "",
      ask_own: typeof f.ask_own === "string" && Array.isArray(f.ask) && f.ask.length && !HEALTH.test(f.title) && !/\d/.test(f.ask_own) ? f.ask_own.trim().slice(0, 160) : "",
      event_time: typeof f.event_time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(f.event_time.trim()) ? f.event_time.trim() : "",
    }));
  // "Chikkamma is fine" filed as something to follow up is news, whatever the model called it.
  const fine = /ಚೆನ್ನಾಗಿ|ಆರಾಮ|\bfine\b|doing well|\bis well\b|ठीक|நல்லா|బాగు/i;
  for (const f of followups.filter((x) => fine.test(`${x.title} ${x.title_own ?? ""}`))) news.push({ person: f.person, text: f.title_own || f.title });
  const open = followups.filter((x) => !fine.test(`${x.title} ${x.title_own ?? ""}`));
  // One note per person, however many times the model mentions them.
  const seen = new Set<string>();
  const once = news.filter((n) => !open.some((f) => f.person.toLowerCase() === n.person.toLowerCase()) && !seen.has(n.person.toLowerCase()) && Boolean(seen.add(n.person.toLowerCase())));
  return { followups: open, news: once };
}

export interface Outcome {
  about_this: boolean;
  /** They have not asked yet, or the answer is not known yet. */
  waiting: boolean;
  summary: string;
  resolved: boolean;
}

/** Read the reply to "how did it go?". It may be an answer, or it may be about something else entirely. */
export async function readOutcome(env: Env, about: string, said: string): Promise<Outcome> {
  const system = [
    "Someone was asked how their check-in with a person about a matter went. Below is the matter and what they replied.",
    "Record only what they said. Never add facts.",
    "- about_this: true only if the reply is about that same person and that same matter. If they talk about a different person or a different matter, it is false.",
    "- summary: one short, plain English sentence of what they reported, written to them as 'you' (for example: You spoke to Ajji and the doctor said her eye is healing well.).",
    "- resolved: true only if they said the matter is over and needs no more check-ins.",
    "- waiting: true if they have not managed to ask yet, could not reach the person, or the answer is still not known (results not out, no reply yet). False once they report anything the person said or what happened.",
  ].join("\n");
  const out = await callTool<Partial<Outcome>>(env, system, `The matter: ${about}\nTheir reply: ${said}`, "record_outcome", "Record how the check-in went.", {
    type: "object",
    properties: {
      about_this: { type: "boolean" },
      summary: { type: "string" },
      resolved: { type: "boolean" },
      waiting: { type: "boolean" },
    },
    required: ["about_this", "summary", "resolved", "waiting"],
  });
  return {
    about_this: out.about_this !== false,
    summary: typeof out.summary === "string" ? out.summary.trim().slice(0, 300) : "",
    resolved: out.resolved === true,
    waiting: out.waiting === true && out.resolved !== true,
  };
}

// ---- Sarvam Prism: is this worth a check-in? -------------------------------

/** A calibrated probability that the entry is something to check in about later. Null if the call fails. */
export async function worthCheckingIn(env: Env, transcript: string, f: Followup): Promise<number | null> {
  try {
    const data = await postJson<{ answers?: { worth?: { noul?: number } } }>(env, "/v2/systemone", {
      model: "sarvam-prism",
      state: `Voice memo: ${transcript}\n\nCandidate follow-up: ${f.person}, ${f.title}${f.event_date ? `, on ${f.event_date}` : ""}.`,
      questions: {
        worth: {
          type: "noul",
          instructions: "Would the speaker want to check in with this person about this matter again later?",
          criteria: {
            true: "Something is still to happen or still open, such as an appointment, an exam, a trip, a decision or a worry",
            false: "Nothing is open; the memo only says the person is fine or reports something already finished",
          },
        },
      },
    });
    const p = data.answers?.worth?.noul;
    return typeof p === "number" ? p : null;
  } catch (err) {
    console.log("prism failed", String(err));
    return null;
  }
}

// ---- Mayura: into their language -------------------------------------------

/** English into the everyday form of the user's language, keeping common English words the way people text. */
export async function toLanguage(env: Env, english: string, lang: string): Promise<string> {
  if (lang === "en-IN" || !LANGUAGES[lang]) return english;
  const data = await postJson<{ translated_text?: string }>(env, "/translate", {
    input: english.slice(0, 900),
    source_language_code: "en-IN",
    target_language_code: lang,
    model: "mayura:v1",
    mode: "code-mixed",
  });
  return (data.translated_text ?? "").trim();
}

// ---- Corrections and register ------------------------------------------------

export type Tone = "" | "informal" | "formal";

/** Apply what the person said after tapping Change: a new date, a different question, how to address people. */
export async function reviseFollowup(env: Env, f: Followup, correction: string, nowMs: number, theirTz: string): Promise<{ followup: Followup; tone: Tone; isCorrection: boolean }> {
  const system = [
    "An assistant drafted the reminder below and the person asked for a change. Apply their correction and return the whole entry.",
    "- is_correction: true only if what they said changes this entry or how they want to be spoken to: a different day, name, question or wording. False if it is a remark about some other person or matter, small talk, or news that needs no reminder (for example 'Thatha is fine'). When false, return the entry unchanged.",
    "- Change only what they ask. Keep every other field exactly as it is.",
    "- If they dislike a question or ask for something else, put a different short, warm English question about the same matter in its place, so the number of questions stays the same. Never invent facts.",
    "- A request about how to address people changes tone only: leave the questions as they are.",
    "- If they give the person's name, use it, in Latin letters.",
    "- If they move the day, set event_date from the calendar below.",
    "- tone: 'informal' if they ask to be addressed, or to address the other person, with the informal singular (ನೀನು, तुम, तू, நீ, నువ్వు) instead of the respectful form; 'formal' if they ask for the respectful form; otherwise an empty string.",
    `Calendar where the person lives (${theirTz}):`,
    calendarLines(nowMs, theirTz),
  ].join("\n");
  const out = await callTool<{ is_correction?: boolean; person?: string; title?: string; event_date?: string; ask?: string[]; tell?: string[]; tone?: string }>(
    env,
    system,
    `The entry: ${JSON.stringify({ person: f.person, title: f.title, event_date: f.event_date, ask: f.ask, tell: f.tell })}\nTheir correction: ${correction}`,
    "revise",
    "Return the corrected entry.",
    {
      type: "object",
      properties: {
        is_correction: { type: "boolean" },
        person: { type: "string" },
        title: { type: "string" },
        event_date: { type: "string" },
        ask: { type: "array", items: { type: "string" } },
        tell: { type: "array", items: { type: "string" } },
        tone: { type: "string", enum: ["", "informal", "formal"] },
      },
      required: ["is_correction", "person", "title", "event_date", "ask", "tell", "tone"],
    },
  );
  const strings = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).slice(0, 2) : fallback);
  return {
    followup: {
      ...f,
      person: typeof out.person === "string" && out.person.trim() ? out.person.trim().slice(0, 40) : f.person,
      title: typeof out.title === "string" && out.title.trim() ? out.title.trim().slice(0, 80) : f.title,
      title_own: typeof out.title === "string" && out.title.trim() && out.title.trim() !== f.title ? "" : f.title_own,
      event_date: typeof out.event_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(out.event_date.trim()) ? out.event_date.trim() : f.event_date,
      ask: strings(out.ask, f.ask),
      ask_own: JSON.stringify(strings(out.ask, f.ask)) === JSON.stringify(f.ask) ? f.ask_own : "",
      tell: strings(out.tell, f.tell),
    },
    tone: out.tone === "informal" || out.tone === "formal" ? out.tone : "",
    isCorrection: out.is_correction !== false,
  };
}

/** Put a translated sentence into the informal singular (ನೀನು, तुम, நீ), changing nothing else. */
export async function makeInformal(env: Env, text: string, lang: string): Promise<string> {
  try {
    const out = await callTool<{ text?: string }>(
      env,
      [
        `This ${LANGUAGES[lang] ?? "Indian-language"} sentence may address the listener with the respectful plural (Kannada ನೀವು, ನಿಮಗೆ, ನಿಮ್ಮ and verbs ending like ಮಾಡಿ, ಹೇಳಿ, ಮಾಡ್ತಿದ್ದೀರಿ; Hindi आप, कीजिए; Tamil நீங்க, பண்ணுங்க; Telugu మీరు).`,
        "Change only those second-person forms to the informal singular used between close friends (Kannada ನೀನು, ನಿನಗೆ, ನಿನ್ನ, ಮಾಡು, ಹೇಳು, ಮಾಡ್ತಿದ್ದೀಯಾ; Hindi तुम, करो; Tamil நீ, பண்ணு; Telugu నువ్వు).",
        "Never touch first-person words (ನಾನು, ನನಗೆ, ನನ್ನ, मैं, मुझे, நான், எனக்கு, నేను, నాకు) or the verbs that go with them: 'I am calling' must stay 'I am calling'.",
        "Keep the meaning, the English words mixed in, the names and the script exactly as they are. If the sentence has no respectful second-person form, return it unchanged.",
      ].join("\n"),
      text,
      "rewrite",
      "Return the rewritten sentence.",
      { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    );
    return typeof out.text === "string" && out.text.trim() ? out.text.trim() : text;
  } catch {
    return text;
  }
}

// ---- Short replies: "calling Amma", "tomorrow evening" -----------------------

/** Is this short message someone saying they are about to call a person? Returns that person's name, or null. */
export async function aboutToCall(env: Env, said: string): Promise<string | null> {
  try {
    const out = await callTool<{ calling_now?: boolean; person?: string }>(
      env,
      "Someone sent a short message to an assistant that keeps track of people they care about. Decide whether they are saying that they are about to call, visit or talk to a person right now and want to be reminded what to ask. A message that reports news or mentions a future event is NOT that. person: the name or kinship word in Latin letters with no case ending (ಅಮ್ಮನಿಗೆ becomes Amma), or empty.",
      said,
      "route",
      "Say whether the speaker is about to call someone.",
      { type: "object", properties: { calling_now: { type: "boolean" }, person: { type: "string" } }, required: ["calling_now", "person"] },
    );
    return out.calling_now && typeof out.person === "string" && out.person.trim() ? out.person.trim().slice(0, 40) : null;
  } catch {
    return null;
  }
}

/** "Tomorrow evening", "ನಾಳೆ ಬೆಳಗ್ಗೆ", "in two hours": the local date and time meant, or null if the reply is not about postponing. */
export async function postponeTo(env: Env, said: string, nowLocal: string, calendar: string): Promise<{ date: string; time: string } | null> {
  try {
    const out = await callTool<{ postpone?: boolean; date?: string; time?: string }>(
      env,
      [
        "Someone was reminded to check in with a person and replied with the message below. Decide whether they are asking to be reminded later instead.",
        "If so, give the local date (YYYY-MM-DD, from the calendar) and time (24-hour HH:MM) they mean. Morning is 09:00, afternoon 14:00, evening 18:00, night 20:30. A day with no time is 10:00.",
        "If the message reports how things went or says anything else, postpone is false.",
        `It is now ${nowLocal}. Calendar:`,
        calendar,
      ].join("\n"),
      said,
      "postpone",
      "Record when to remind again.",
      { type: "object", properties: { postpone: { type: "boolean" }, date: { type: "string" }, time: { type: "string" } }, required: ["postpone", "date", "time"] },
    );
    if (!out.postpone || !/^\d{4}-\d{2}-\d{2}$/.test(out.date ?? "") || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(out.time ?? "")) return null;
    return { date: out.date!, time: out.time! };
  } catch {
    return null;
  }
}

// ---- Bulbul: the spoken nudge ----------------------------------------------

/** Text to an Ogg/Opus voice note Telegram can play. Keep digits out of the text: they are misread. */
export async function speak(env: Env, text: string, lang: string): Promise<Uint8Array> {
  const data = await postJson<{ audios?: string[] }>(env, "/text-to-speech", {
    text: text.slice(0, 900),
    target_language_code: LANGUAGES[lang] ? lang : "en-IN",
    model: env.TTS_MODEL || "bulbul:v3",
    speaker: env.TTS_SPEAKER || "neha",
    pace: Math.min(2, Math.max(0.5, Number(env.TTS_PACE) || 1.3)),
    output_audio_codec: "opus",
    speech_sample_rate: 24000,
  });
  const b64 = data.audios?.[0];
  if (!b64) throw new Error("bulbul returned no audio");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- Where someone lives ---------------------------------------------------

/** "Pune", "near Toronto", "ಮೈಸೂರು" to an IANA time zone. Null if the place is not recognised. */
export async function findTimeZone(env: Env, place: string): Promise<string | null> {
  try {
    const out = await callTool<{ zone?: string }>(
      env,
      "Give the IANA time zone name (such as Asia/Kolkata, Europe/Stockholm, America/Toronto) for the place the user names. If you do not recognise the place, return an empty string.",
      place.slice(0, 80),
      "set_time_zone",
      "Set the time zone for a place.",
      { type: "object", properties: { zone: { type: "string" } }, required: ["zone"] },
    );
    const zone = (out.zone ?? "").trim();
    if (!zone) return null;
    new Intl.DateTimeFormat("en-US", { timeZone: zone }); // throws on an invalid zone
    return zone;
  } catch {
    return null;
  }
}
