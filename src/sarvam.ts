// Every call to Sarvam lives here. Nine products, each with one visible job:
//   saaras:v4      speech-to-text   hears the memo (Kannada, English, or both)
//   sarvam-105b    chat             pulls out who, what and when
//   gemma4         chat             an open model on Token Factory, asked when Sarvam 105B does not answer
//   dictate-v1     dictation        writes out a voice note longer than half a minute
//   sarvam-prism   judgement        decides what is worth a check-in
//   mayura:v1      translation      puts the question into their language
//   bulbul         text-to-speech   speaks the nudge
//   managed agent  Cowork platform  picks the one matter to raise first on Sunday

import type { Env } from "./env";
import { KANNADA_ENDINGS, sameKin, sameName, settleName } from "./names";
import { splitOgg, isOgg } from "./ogg";
import { addDays, calendarLines, localParts, parseYmd, secondsUntil, settleDate, writtenDate, ymd, zonedToUtc } from "./time";

const BASE = "https://api.sarvam.ai";

/** Thrown when the whole deployment has used up its Sarvam calls for the day. */
export class OverBudget extends Error {}

/**
 * Every call to Sarvam is counted against one daily total, kept by the store named "global",
 * so no person and no crowd can run up the bill. Calls made for guests are also counted against
 * a smaller total of their own, so a crowd cannot use up the owner's share.
 * If the counter cannot be reached the call goes ahead.
 */
async function charge(env: Env): Promise<void> {
  let res: Response;
  try {
    res = await env.CHAT.get(env.CHAT.idFromName("global")).fetch(`https://chat/spend${env.GUEST ? "?guest=1" : ""}`);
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

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---- Saaras: speech to text ------------------------------------------------

/** Every language Saaras can hear: the 22 scheduled languages of India, and English. */
export const LANGUAGES: Record<string, string> = {
  "kn-IN": "Kannada", "hi-IN": "Hindi", "ta-IN": "Tamil", "te-IN": "Telugu", "ml-IN": "Malayalam", "mr-IN": "Marathi",
  "bn-IN": "Bengali", "gu-IN": "Gujarati", "pa-IN": "Punjabi", "od-IN": "Odia", "en-IN": "English",
  "as-IN": "Assamese", "ur-IN": "Urdu", "ne-IN": "Nepali", "kok-IN": "Konkani", "ks-IN": "Kashmiri", "sd-IN": "Sindhi",
  "sa-IN": "Sanskrit", "sat-IN": "Santali", "mni-IN": "Manipuri", "brx-IN": "Bodo", "mai-IN": "Maithili", "doi-IN": "Dogri",
};

/**
 * The eleven languages Sarvam covers end to end. Bulbul has a voice for these, Mayura writes
 * them the everyday way with English words mixed in, and the text detector knows them.
 * In the other twelve Kalaji still listens and remembers, but a reminder arrives as text,
 * and its set phrases come from Sarvam Translate, which writes formally.
 */
const FULL = new Set(["kn-IN", "hi-IN", "ta-IN", "te-IN", "ml-IN", "mr-IN", "bn-IN", "gu-IN", "pa-IN", "od-IN", "en-IN"]);
export const canSpeak = (lang: string): boolean => FULL.has(lang);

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

async function listen(env: Env, chunk: Uint8Array, mode: "codemix" | "transcribe" | "translate", names: string[] = []): Promise<{ text: string; lang: string | null; sure: number | null }> {
  const form = new FormData();
  form.append("file", new Blob([chunk], { type: "audio/ogg" }), "memo.ogg");
  form.append("model", "saaras:v4");
  form.append("mode", mode);
  form.append("language_code", "unknown");
  // The names this person has used before, so Saaras leans towards hearing them again the same way.
  // Sarvam takes up to 50 terms of 64 characters; they bias what is heard and never force it.
  const keyterms = [...new Set(names.map((n) => n.trim()).filter((n) => n && n.length <= 64))].slice(0, 50);
  if (keyterms.length) form.append("keyterms", JSON.stringify(keyterms));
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

// ---- Dictate: a long voice note, written out clean ---------------------------

/**
 * A note longer than half a minute goes to Dictate whole. It comes back as one clean text, with the
 * "um"s and the false starts taken out and English words left in Latin letters, where Saaras would
 * need it cut into pieces that break in the middle of a sentence. Dictate works as a job: hand the
 * recording over, look in every five seconds, read the text, then delete the job. Null if it has no answer in time.
 */
async function dictate(env: Env, audio: Uint8Array): Promise<{ text: string; lang: string | null } | null> {
  const headers = { "api-subscription-key": env.SARVAM_API_KEY };
  const form = new FormData();
  form.append("file", new Blob([audio], { type: "audio/ogg" }), "memo.ogg");
  form.append("model", "dictate-v1-2026-11-05");
  form.append("language_code", "auto");
  form.append("mode", "codemix");
  await charge(env);
  const made = await fetch(BASE + "/v2/dictate/jobs", { method: "POST", headers, body: form });
  if (!made.ok) throw new Error(`Sarvam Dictate returned ${made.status}: ${(await made.text()).slice(0, 300)}`);
  const { job_id } = (await made.json()) as { job_id: string };
  let out: { text: string; lang: string | null } | null = null;
  for (let i = 0; i < 9 && !out; i++) {
    await pause(5000);
    const res = await fetch(`${BASE}/v2/dictate/jobs/${job_id}`, { headers });
    if (!res.ok) continue;
    const job = (await res.json()) as { job_state?: string; result?: { text?: string; language_code?: string } };
    if (job.job_state === "Failed") break;
    if (job.job_state !== "Completed") continue;
    // Dictate says or-IN for Odia; the rest of Sarvam says od-IN.
    const code = job.result?.language_code === "or-IN" ? "od-IN" : (job.result?.language_code ?? "");
    out = { text: (job.result?.text ?? "").trim(), lang: LANGUAGES[code] ? code : null };
  }
  // The recording is not left with Sarvam once it has been read.
  await fetch(`${BASE}/v2/dictate/jobs/${job_id}`, { method: "DELETE", headers }).catch(() => null);
  return out;
}

/**
 * Speech to text. `english` is set when the speaker moved between several languages in one note:
 * Saaras writes a note in one language, so the parts in the others come out garbled, and its
 * English rendering of the same audio is kept alongside to recover them.
 */
export async function transcribe(env: Env, audio: Uint8Array, names: string[] = []): Promise<{ text: string; lang: string | null; english: string }> {
  const chunks = isOgg(audio) ? splitOgg(audio, 28) : [audio];
  // Longer than one Saaras request can take: Dictate reads it whole. If it cannot, Saaras reads it in pieces.
  if (chunks.length > 1) {
    const whole = await dictate(env, audio).catch((err) => {
      if (err instanceof OverBudget) throw err;
      console.log("dictate failed", String(err).slice(0, 200));
      return null;
    });
    if (whole?.text && !degenerate(whole.text)) return { text: whole.text, lang: whole.lang, english: "" };
  }
  const parts: string[] = [];
  const english: string[] = [];
  let lang: string | null = null;
  let unsure = false;
  for (const chunk of chunks) {
    let heard = await listen(env, chunk, "codemix", names);
    // Some English-heavy notes come back from codemix as rows of dots; plain transcription reads them fine.
    if (heard.text && degenerate(heard.text)) heard = await listen(env, chunk, "transcribe", names);
    if (heard.text && degenerate(heard.text)) heard = { ...heard, text: "" };
    if (heard.text) parts.push(heard.text);
    if (!lang && heard.lang) lang = heard.lang;
    if (heard.sure !== null && heard.sure < 0.85) unsure = true;
  }
  if (unsure) {
    for (const chunk of chunks) {
      const second = await listen(env, chunk, "translate", names).catch(() => null);
      if (second?.text && !degenerate(second.text)) english.push(second.text);
    }
  }
  return { text: parts.join(" ").trim(), lang, english: english.join(" ").trim() };
}

/** Which language a typed message is in. Null if Sarvam cannot say. */
export async function detectLanguage(env: Env, text: string): Promise<string | null> {
  try {
    const byScript = languageOfScript(text);
    if (byScript) return byScript;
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
  /** The number of something already saved that this entry takes the place of ("it was moved to Tuesday"), or 0. */
  replaces?: number;
  /** The day the speaker said they will call or want the reminder, when it is not the day of the matter itself. Used once, when the plan is made. */
  call_date?: string;
  /** Seconds from now, when the speaker asked to be reminded after a delay ("in ten minutes"). Used once, when the plan is made. */
  remind_in?: number;
  /** Who passed this on, when it was not the person themselves ("Akka said Appa skipped his check-up"). */
  told_by?: string;
  /** A good or everyday thing asked about once, a week on. No second reminder follows it. */
  gentle?: boolean;
  /**
   * 'pay': something due to be paid by event_date (a bill, a premium). 'stock': tablets or another supply that
   * runs out on event_date. Both are asked about a few days before the day, while there is still time to act.
   */
  kind?: "pay" | "stock";
  /** Someone else who is taking care of this for the person ("Akka will pay Appa's premium"). The question goes to them. */
  handled_by?: string;
}

interface ChatResponse {
  choices: Array<{ message: { content?: string; tool_calls?: Array<{ function: { name: string; arguments: string } }> } }>;
}

/** The open model on Sarvam's Token Factory that stands in when Sarvam 105B does not answer. */
const STAND_IN = "gemma4";

async function callTool<T>(env: Env, system: string, user: string, name: string, description: string, parameters: object): Promise<T> {
  // Sarvam 105B is asked first, twice: now and then it answers in prose instead of calling the tool.
  // If it is unreachable, or twice gives no answer, an open model on Token Factory is asked once,
  // so that a note is not lost to a bad minute. Same endpoint, same key, same tool.
  for (let attempt = 0; ; attempt++) {
    const model = attempt < 2 ? "sarvam-105b" : STAND_IN;
    let data: ChatResponse | null = null;
    try {
      data = await postJson<ChatResponse>(env, "/v2/chat/completions", {
        model,
        reasoning_effort: "none",
        // The first try is as repeatable as the model allows: the same memo should be read the same way twice.
        temperature: attempt === 0 ? 0 : attempt === 1 ? 0.4 : 0,
        seed: 7,
        max_tokens: 1500,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        tools: [{ type: "function", function: { name, description, parameters } }],
        tool_choice: { type: "function", function: { name } },
      });
    } catch (err) {
      if (err instanceof OverBudget || attempt >= 2) throw err;
      console.log(`${model} did not answer, asking ${STAND_IN}`, String(err).slice(0, 200));
      attempt = 1; // straight to the stand-in
      continue;
    }
    const call = data.choices[0]?.message.tool_calls?.[0];
    try {
      if (call) return JSON.parse(call.function.arguments) as T;
    } catch {
      // Arguments that are not JSON count as no answer.
    }
    if (attempt >= 2) throw new Error("neither sarvam-105b nor the stand-in returned a tool call");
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

/** True if the text has letters of a script that the memo never used: the model translated, the speaker did not say it. */
function otherScript(text: string, transcript: string): boolean {
  return [...text].some((ch) => ch > "\u024f" && /\p{L}/u.test(ch) && !transcript.includes(ch));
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
const DAY_STEMS = [
  "ಇವತ್ತ", "ನಾಳೆ", "ನಾಳಿನ", "ನಿನ್ನೆ", "ಇಂದಿನ",
  "இன்னைக்கு", "இன்னிக்கு", "இன்று", "இன்றைய", "நாளை", "நேத்து", "நேற்று", "நேற்றைய",
  "ఈరోజు", "ఇవాళ", "రేపు", "రేపటి", "నిన్నటి",
  "उद्या", "आजच", "कालच",
  "ഇന്ന്", "ഇന്നത്തെ", "നാളെ", "നാളത്തെ", "ഇന്നലെ",
  "আগামীকাল", "গতকাল", "আজকে", "আজকের", "কালকে", "কালকের",
  "આવતીકાલ", "ગઈકાલ", "આજન", "કાલે", "ਭਲਕੇ", "ଆଜି", "କାଲି",
];
// Whole words only. నిన్న is "yesterday" and నిన్ను is "you"; आज is "today" and आजी is a grandmother.
const DAY_EXACT = /^(today|tomorrow|yesterday|tonight|ಇಂದು|నిన్న|आज|कल|काल|আজ|কাল|આજે|ਅੱਜ|ਕੱਲ੍ਹ|آج|کل)$/i;
/**
 * True when a sentence names a day relative to when it was said. "How did tomorrow's appointment go?"
 * is wrong by the time it is asked, so such a question is never kept for later.
 */
export function namesADay(text: string): boolean {
  if (/ఈ\s+రోజు/.test(text)) return true;
  return text.split(/[\s,.?!।۔؟،"'’“”()]+/).some((w) => DAY_EXACT.test(w) || DAY_STEMS.some((stem) => w.startsWith(stem)));
}
/**
 * The English question, with the day taken out: "How did tomorrow's interview go?" is asked after
 * tomorrow has passed. A day word is only cut where the sentence stands without it.
 */
export function withoutDay(ask: string): string {
  return ask
    .replace(/\b(today|tomorrow|yesterday|tonight)['’]s\b/gi, "the")
    .replace(/\b(go|say|said|well|happen|happened|out)\s+(today|tomorrow|yesterday|tonight)(?=[?.!]*$)/i, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function withoutDate(titleOwn: string): string {
  const words = titleOwn.trim().split(/\s+/).filter((w) => !/\d/.test(w) && !MONTHS.test(w) && !DAY_WORDS.test(w));
  // More than four words is a sentence, not a name for the matter: better none than that.
  return words.length > 4 ? "" : words.join(" ");
}

const DEVANAGARI = /[\u0900-\u097f]/;
const BENGALI = /[\u0980-\u09ff]/;
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefc]/;
const OL_CHIKI = /[\u1c50-\u1c7f]/;
const MEITEI = /[\uabc0-\uabff\uaae0-\uaaff]/;
/** The script each language is written in here. Sindhi is Devanagari and Manipuri is Meitei Mayek, as Sarvam writes them. */
const SCRIPTS: Record<string, RegExp> = {
  "hi-IN": DEVANAGARI, "mr-IN": DEVANAGARI, "ne-IN": DEVANAGARI, "kok-IN": DEVANAGARI, "mai-IN": DEVANAGARI, "doi-IN": DEVANAGARI,
  "sa-IN": DEVANAGARI, "brx-IN": DEVANAGARI, "sd-IN": DEVANAGARI, "bn-IN": BENGALI, "as-IN": BENGALI,
  "pa-IN": /[\u0a00-\u0a7f]/, "gu-IN": /[\u0a80-\u0aff]/, "od-IN": /[\u0b00-\u0b7f]/, "ta-IN": /[\u0b80-\u0bff]/,
  "te-IN": /[\u0c00-\u0c7f]/, "kn-IN": /[\u0c80-\u0cff]/, "ml-IN": /[\u0d00-\u0d7f]/,
  "ur-IN": ARABIC, "ks-IN": ARABIC, "sat-IN": OL_CHIKI, "mni-IN": MEITEI,
};
const ANY_SCRIPT = /[\u0900-\u0d7f\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefc\u1c50-\u1c7f\uabc0-\uabff\uaae0-\uaaff]/;

/** True when the text has letters of any script an Indian language is written in, other than Latin. */
export function hasOwnScript(text: string): boolean {
  return ANY_SCRIPT.test(text);
}

/** True if every Indian-script letter in the text belongs to the script of that language. */
export function inScriptOf(text: string, lang: string): boolean {
  if (lang === "en-IN") return !ANY_SCRIPT.test(text);
  const own = SCRIPTS[lang];
  if (!own) return false;
  return [...text].every((ch) => !ANY_SCRIPT.test(ch) || own.test(ch));
}

/**
 * A guess at the language of typed text from its script alone, for the scripts that settle it.
 * Sarvam's detector knows eleven languages; this covers Urdu, Santali, Manipuri and Assamese.
 * The languages that share Devanagari cannot be told apart this way.
 */
export function languageOfScript(text: string): string | null {
  // One borrowed phrase settles nothing: most of the words have to be in the script. Marks and digits are not words.
  const words = text.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const inScript = (script: RegExp) => words.filter((w) => [...w].some((ch) => /\p{L}/u.test(ch) && script.test(ch)));
  const mostly = (script: RegExp) => inScript(script).length * 2 > words.length;
  if (mostly(OL_CHIKI)) return "sat-IN";
  if (mostly(MEITEI)) return "mni-IN";
  if (mostly(ARABIC)) return "ur-IN";
  // ৰ and ৱ are written in Assamese and not in Bengali. One of them in a long text may be a slip.
  const assamese = (text.match(/[\u09f0\u09f1]/g) ?? []).length;
  if (mostly(BENGALI) && (assamese >= 2 || (assamese === 1 && inScript(BENGALI).length <= 4))) return "as-IN";
  return null;
}

/** News about someone that needs no reminder: "Thatha is fine". Kept so it can be said back before a call. */
/**
 * The person must be in the memo. The model gives the word as the speaker said it; if neither
 * that word nor the Latin name is in what was said, the person was made up.
 */
export function named(entry: { person?: unknown; person_own?: unknown }, transcript: string): boolean {
  return mentions(entry, transcript).length > 0;
}

/** Every place in the memo where that person is mentioned, as positions in the text. */
export function mentions(entry: { person?: unknown; person_own?: unknown }, transcript: string): number[] {
  const memo = transcript.toLowerCase();
  const own = typeof entry.person_own === "string" ? entry.person_own.trim().toLowerCase() : "";
  const latin = typeof entry.person === "string" ? entry.person.trim().toLowerCase() : "";
  const kannada = /[\u0c80-\u0cff]/.test(own);
  // The ending changes with the sentence (ಅಜ್ಜಿ, ಅಜ್ಜಿದು, ಅಜ್ಜಿಗೆ), so the word is also looked for without the one it has.
  // In Kannada what follows the word must be nothing or an ending: ಅಮ್ಮ is not in ಅಮ್ಮಮ್ಮ, nor ರವಿ in ರವಿವಾರ.
  // Elsewhere a match that stops just before a vowel sign is a different word.
  const vowelSign = /[\u093e-\u094c\u0bbe-\u0bcc\u0c3e-\u0c4c\u0cbe-\u0ccc\u0d3e-\u0d4c]/;
  const rest = (i: number) => (/^[\p{L}\p{M}\u200c\u200d]*/u.exec(memo.slice(i))?.[0] ?? "").replace(/[\u200c\u200d]/g, "");
  const all = (word: string): number[] => {
    const at: number[] = [];
    for (let i = memo.indexOf(word); i >= 0; i = memo.indexOf(word, i + 1)) {
      const after = i + word.length;
      if (kannada ? rest(after) === "" || KANNADA_ENDINGS.includes(rest(after)) || ["ನ", "ಯ"].includes(rest(after)) : !vowelSign.test(memo.charAt(after))) at.push(i);
    }
    return at;
  };
  let at: number[] = [];
  if (own.length >= 2) at = all(own);
  // The same person with another ending elsewhere in the memo: ಅಮ್ಮನಿಗೆ here, ಅಮ್ಮ there.
  const bare = own.replace(/[\u200c\u200d]/g, "");
  for (const ending of KANNADA_ENDINGS) {
    if (!bare.endsWith(ending)) continue;
    const stem = bare.slice(0, bare.length - ending.length);
    if ([...stem].length < 3 || stem.endsWith("\u0c82")) continue;
    at = [...new Set([...at, ...all(stem)])].sort((a, b) => a - b);
    break;
  }
  if (at.length === 0 && !kannada && own.length >= 6) at = all(own.slice(0, -2));
  if (at.length === 0 && latin.length >= 3) for (let i = memo.indexOf(latin); i >= 0; i = memo.indexOf(latin, i + 1)) at.push(i);
  return at;
}

/**
 * Words belong to the person they were said about. In a memo about several people the model sometimes
 * hands one person's "Monday", or one person's back pain, to someone else. Words stay with whoever is
 * named in their sentence; failing that, with the last person named before them or the one named in
 * the sentence that follows. Returns true when the words are this person's, or when it cannot tell.
 */
export function ownsWords(entry: { person: string; person_own?: string }, words: string, people: { person: string; person_own?: string }[], transcript: string): boolean {
  return whoseWords(entry, words, people, transcript) === "mine";
}

/**
 * "mine" when the words are this person's or it cannot be told; "named" when their sentence names someone
 * else on the list and not this person; "guessed" when no one is named there and someone else was named last.
 */
export function whoseWords(entry: { person: string; person_own?: string }, words: string, people: { person: string; person_own?: string }[], transcript: string): "mine" | "named" | "guessed" {
  const phrase = words.trim().toLowerCase();
  if (!phrase) return "mine";
  // A forwarded message is its sender speaking: "mine is on Thursday" is theirs, whoever else the sentence names.
  const sender = /^\[This message was sent to the speaker by (.+?)\. The words below/.exec(transcript)?.[1] ?? "";
  if (sender && (sender.toLowerCase() === entry.person.toLowerCase() || sameName(sender, entry.person))) return "mine";
  // The English rendering at the end of a mixed-language memo names nobody the way the memo does, so it is left out.
  const tail = transcript.indexOf("\n[The same in English:");
  const memo = (tail >= 0 ? transcript.slice(0, tail) : transcript).toLowerCase();
  // In a forwarded message "I" and "my" are the sender, whom no sentence names.
  const forwarded = transcript.startsWith("[This message was sent");
  const spots: number[] = [];
  for (let i = memo.indexOf(phrase); i >= 0; i = memo.indexOf(phrase, i + 1)) spots.push(i);
  // The model put it in other words than the speaker did: nothing to check it against.
  if (spots.length === 0) return "mine";
  const who = new Map<string, number[]>();
  for (const p of people) who.set(p.person.toLowerCase(), [...(who.get(p.person.toLowerCase()) ?? []), ...mentions(p, transcript)]);
  if (who.size <= 1) return "mine";
  const me = entry.person.toLowerCase();
  const stop = /[.?!।۔؟᱾꯫\n]/;
  const namedIn = (from: number, to: number) => [...who].filter(([, at]) => at.some((i) => i >= from && i < to)).map(([name]) => name);
  let named = false;
  for (const spot of spots) {
    let start = spot;
    while (start > 0 && !stop.test(memo.charAt(start - 1))) start--;
    let end = spot;
    while (end < memo.length && !stop.test(memo.charAt(end))) end++;
    const here = namedIn(start, end);
    if (here.length) {
      if (here.includes(me)) return "mine";
      named = true;
      continue;
    }
    if (forwarded) return "mine";
    let last = -1;
    let before = "";
    for (const [name, at] of who) for (const i of at) if (i < start && i > last) [last, before] = [i, name];
    let next = end;
    while (next < memo.length && stop.test(memo.charAt(next))) next++;
    let nextEnd = next;
    while (nextEnd < memo.length && !stop.test(memo.charAt(nextEnd))) nextEnd++;
    if (!before || before === me || namedIn(next, nextEnd).includes(me)) return "mine";
  }
  return named ? "named" : "guessed";
}

/** The day the model gave an entry must be a day the memo gave that person. */
export function ownsDate(entry: { person: string; person_own?: string; date_phrase?: string }, people: { person: string; person_own?: string }[], transcript: string): boolean {
  return ownsWords(entry, entry.date_phrase ?? "", people, transcript);
}

/** The matter must be one the memo gave that person: Chikkamma's back pain is not Ajji's. */
export function ownsMatter(entry: { person: string; person_own?: string; title_own?: string }, people: { person: string; person_own?: string }[], transcript: string): boolean {
  return whoseMatter(entry, people, transcript) === "mine";
}
export function whoseMatter(entry: { person: string; person_own?: string; title_own?: string }, people: { person: string; person_own?: string }[], transcript: string): "mine" | "named" | "guessed" {
  const own = (entry.title_own ?? "").split(/[,;]/)[0].trim();
  if (!own) return "mine";
  if (transcript.toLowerCase().includes(own.toLowerCase())) return whoseWords(entry, own, people, transcript);
  // Not word for word in the memo: go by its first real word instead.
  const word = own.split(/\s+/).find((w) => [...w].length >= 3);
  return word ? whoseWords(entry, word, people, transcript) : "mine";
}

/** "leg pain and doctor appointment" names two matters. The first is the one the entry is about. */
export function oneMatter(title: string): string {
  const first = title.split(/\s+(?:and|&)\s+|\s*[,;]\s*/i)[0].trim();
  return first.length >= 3 ? first : title.trim();
}

const WELL = /ಚೆನ್ನಾಗಿ|ಹುಷಾರಾಗಿ|ಹುಷಾರಿದ್ದ|ಆರಾಮ|ಕ್ಷೇಮ|\bfine\b|\bwell\b|all good|\bokay\b|ठीक|अच्छ[ाीे]|बढ़िया|நல்லா|நலம்|சுகம்|బాగు|బాగా|క్షేమ/i;
// A negative anywhere after the Kannada word counts: ಚೆನ್ನಾಗಿ ಕಾಣ್ತಿಲ್ಲ is "cannot see well". ಎಲ್ಲ ಚೆನ್ನಾಗಿದೆ, "all is well", has it before.
const NOT_WELL = /(ಚೆನ್ನಾಗಿ|ಹುಷಾರ|ಆರಾಮ).*(ಲ್ಲ(?![\u0c80-\u0cff])|ಲ್ಲವ|ಲ್ವ)|ಇಲ್ಲ|ಇಲ್ವ|யில்ல|\bnot\b|n['’]t\b|unwell|hardly|never|no longer|नही|இல்ல|లేదు|లేరు|కాదు|pain|ನೋವ|दर्द|வலி|నొప్పి|fever|ಜ್ವರ|बुखार|జ్వర|దగ్గు/i;

/** "ಹುಷಾರಾಗಿದ್ದಾರೆ", "doing well", "ठीक है": someone is simply fine. "ಚೆನ್ನಾಗಿಲ್ಲ" and "not well" are the opposite. */
export function isFine(text: string): boolean {
  return WELL.test(text) && !NOT_WELL.test(text);
}

export interface News {
  person: string;
  text: string;
  /** Who passed this on, when it was not the person themselves. */
  told_by?: string;
}

export async function extractFollowups(env: Env, transcript: string, nowMs: number, theirTz: string): Promise<Followup[]> {
  return (await readMemo(env, transcript, nowMs, theirTz)).followups;
}

export interface Saved {
  id: number;
  person: string;
  title: string;
  date: string;
}

export async function readMemo(env: Env, transcript: string, nowMs: number, theirTz: string, known: string[] = [], saved: Saved[] = []): Promise<{ followups: Followup[]; news: News[]; cancelled: number[] }> {
  const system = [
    "You read a short voice memo someone recorded about people they care about (family, friends, colleagues) who live far away.",
    "The memo may be in any Indian language, English, or a mix. Find the things worth checking in about later, one entry per person.",
    "Rules:",
    "- Use only what the memo says. Never add facts, outcomes or feelings.",
    "- person: the name or kinship word the speaker used, ALWAYS written in Latin letters and in its plain form with no case ending. ತಾತಂಗೆ becomes Thatha, ಅಮ್ಮನಿಗೆ becomes Amma, ಚಿಕ್ಕಮ್ಮ becomes Chikkamma, ಅಜ್ಜಿದು and ಅಜ್ಜಿಗೆ become Ajji (a grandmother, never Ajja), ಅಜ್ಜನಿಗೆ becomes Ajja, दादी को becomes Dadi. Never output Indian script here.",
    "- person_own: that same name or kinship word exactly as it appears in the memo, in the memo's own script and with whatever ending it has there (ಅಜ್ಜಿದು, ಅಮ್ಮಂದು, Rohan, दादी). Every person must be someone the memo actually mentions: never add a relative the memo does not name.",
    "- ONE entry per person. Several things said about the same person (a leg pain and the doctor's appointment for it; a wedding, its invitations, and a promise to call on Tuesday) are one entry, named by the main matter. Only when the memo gives the same person two different days are there two entries, one for each day.",
    "- A sentence with no new name continues about the person just mentioned: 'Amma had her operation, so they said she can start work in a few days' is all about Amma, and is ONE entry, not two.",
    "- title: two to four English words naming the matter as a noun phrase (eye appointment, job interview, leg pain, switching to Airtel). Not a sentence.",
    "- title_own: the same one matter in two or three of the speaker's own words, in the language and script they used, keeping any English words they mixed in (ಕಾಲು ನೋವು, interview, test results, आँख का operation). No comma, no second matter, and never the person or the date.",
    "- If the matter has already happened (yesterday, last Monday, ನಿನ್ನೆ, कल when it means yesterday), event_date is an empty string: the calendar holds only today and the days ahead.",
    "- event_date: the date the matter happens, as YYYY-MM-DD, taken from the calendar below. Empty string if the memo gives no day.",
    "- date_phrase: the speaker's own words for the day (Thursday, ನಾಳೆ), or empty.",
    "- ask: exactly one short, plain English question the speaker would naturally put to that person afterwards, addressed as 'you'. Ask about the thing itself and nothing else: 'How did the interview go?', 'What did the doctor say?', 'Did you switch to Airtel?'. When the matter is someone's health or recovery, 'How are you feeling?' is the right question. Otherwise do not ask about feelings, plans or preparation. Do not mention the day in it.",
    "- ask_own: that same question as the speaker would say it to that person, in the same language and script as the memo itself (a Hindi memo gets a Hindi question, a Kannada memo a Kannada one), short and natural, keeping the English words people mix in. Use the respectful form for elders. Do not mention the day in it. For a memo in English, repeat ask. Empty if ask is empty.",
    "- A message that only says the speaker is calling, or is about to call or meet someone, has nothing to follow up: return an empty list. Never borrow a matter from the examples in these rules.",
    "- If the matter has already happened and the memo says how it went (the operation was today and went well, the interview is over), do not ask how it went: the speaker knows. The follow-up is about what comes next, and title, title_own and ask are about that: recovery after an operation ('How is the recovery going?'), the result after an interview ('Any news after the interview?'), going back to work.",
    "- Someone coming back after an illness, an operation or a journey, starting something new, or waiting for a result is worth a follow-up even if the speaker does not say so.",
    "- 'This evening', 'today', ಸಂಜೆ, ಇವತ್ತು, आज and the like mean the date marked (today) in the calendar below, even if that hour has already passed. Only 'tomorrow', ನಾಳೆ, कल mean the date marked (tomorrow).",
    "- A weekday name (Monday, ಗುರುವಾರ, शुक्रवार) means the first date with that weekday in the calendar below, counting from today. Never skip a week.",
    "- One matter per entry, named by its main noun: 'leg pain', not 'leg pain and doctor visit'; 'switching to Airtel', not 'Tata Sky not working and switching to Airtel'.",
    "- tell: things the speaker said they want to tell or do for that person. Often empty.",
    "- evidence: the exact words from the memo this entry rests on, copied verbatim.",
    "- told_by: ONLY when the speaker says someone else told them this about the person ('Akka said Appa skipped his check-up', 'I heard from Chikkappa that Ajji fell', ಅಕ್ಕ ಹೇಳಿದ್ಲು, दीदी ने बताया), the name of the one who told them, in Latin letters. Empty string when the person told the speaker themselves or the memo does not say. The entry is about the person the news concerns, never about the one who told it, and the one who told it gets no entry unless the memo also says something about them. ask and tell never name the one who told: the question is put to the person as someone who simply cares.",
    "- handled_by: the name, in Latin letters, of someone other than that person who the memo says is taking care of this matter for them ('Akka said she will pay Appa's premium' gives Akka; 'Chikkappa is taking Ajji to the eye hospital' gives Chikkappa). An empty string in every other case, and when it is the speaker who will do it. It changes nothing else about the entry.",
    "- event_time: the time of day the matter itself happens, if the memo gives one, as 24-hour HH:MM on that person's clock. 'ten in the morning' is 10:00. A part of the day counts: morning, ಬೆಳಗ್ಗೆ, सुबह is 09:00; afternoon, ಮಧ್ಯಾಹ್ನ, दोपहर is 14:00; evening, ಸಂಜೆ, शाम is 18:00; night, ರಾತ್ರಿ, रात is 20:00. Empty string if the memo gives none.",
    "- call_time: ONLY if the speaker says at what time they themselves want to call, check in or be reminded (for example 'I will call around 2 my time', 'remind me at 3:37'), that time as 24-hour HH:MM, reading a bare hour as daytime (2 means 14:00). The time of an appointment or event is never call_time. Empty string otherwise.",
    "- call_part: the part of the day the speaker gives for their own call or for the reminder, when they give no clock time for it ('I will call her in the evening', 'remind me on Sunday night', 'remind me tomorrow morning', ಸಂಜೆ call ಮಾಡ್ತೀನಿ, ನಾಳೆ ಬೆಳಗ್ಗೆ ನೆನಪಿಸು, शाम को call करूँगा): 'morning', 'afternoon', 'evening' or 'night'. Empty string otherwise. The part of the day of the appointment or event itself belongs in event_time, never here.",
    "- call_date: ONLY if the speaker names the day they will call or want the reminder ('remind me tomorrow evening', 'I will call on Saturday'), that date as YYYY-MM-DD from the calendar below. Empty string otherwise. The day of the appointment or event itself is event_date, never this.",
    "- remind_in: ONLY if the speaker asks to be reminded after a delay ('remind me in ten minutes', 'in 10 seconds', 'after an hour', ಒಂದು ಗಂಟೆ ಆದ್ಮೇಲೆ ನೆನಪಿಸು), that delay in seconds: ten minutes is 600. 0 otherwise. A clock time ('remind me at 3:37') is call_time, not this.",
    "- call_zone: 'mine' if that time is on the speaker's own clock, which is the default, or 'theirs' if it is on the other person's clock.",
    "- The person is whoever the matter is about. If the speaker talked to Amma about Amma's own doctor visit, the person is Amma.",
    "- kind: 'pay' when the matter is something that person has to pay by a day (a bill, an insurance premium, rent, fees, a loan instalment, tax). event_date is the day it is due, title names what is paid without the word due ('electricity bill', 'health insurance premium'), and ask is whether it has been paid ('Has the electricity bill been paid?').",
    "- kind: 'stock' when the memo says how much of a medicine or another supply that person has left ('ten BP tablets left, one every night', 'insulin for a week', ಮಾತ್ರೆ ಇನ್ನು ಹತ್ತು ಇದೆ). title names it ('BP tablets'), left is the number left, per_day is how many are used in a day (one every night is 1, twice a day is 2), and if the memo gives days instead of a count, left is that number of days and per_day is 1. event_date and date_phrase are empty: the day it runs out is worked out from the numbers. ask is whether they have more ('Have you got the next strip of BP tablets?').",
    "- kind is an empty string for everything else, and then left and per_day are 0.",
    "- repeat: 'yearly' for a birthday or anniversary; 'monthly' or 'weekly' only if the speaker says it happens every month or every week. 'Next month' or 'next week' is a single date, so repeat is 'none'. Otherwise 'none'.",
    "- If the memo ends with a note in square brackets giving the same thing in English, the speaker moved between several languages and the transcript above it is garbled in places. Use both, and trust the English where they differ.",
    "- If the speaker says they need to talk to, call, message or email someone, that is an entry even though nothing has happened yet: person is who they must reach (a company or office counts, by its name), title is what it is about or simply 'call' or 'email', tell is what they want to say, ask is empty. If they give a time for it ('at 3 PM', 'at 8 in the morning'), that is call_time on the speaker's own clock, and the day they give is event_date.",
    "- If the memo begins with a note in square brackets saying who it is about, every entry is about that person unless the memo clearly names someone else as the one it happens to. A doctor, teacher or office that person deals with is never the person.",
    "- If the memo begins with a note in square brackets saying it was sent by someone, that sender is the person the matter is about, and 'I' or 'me' in the memo means that sender.",
    "- Leave out of followups anything that needs no follow-up, such as someone simply being fine. That goes in news instead.",
    "- news: one entry for each person the memo gives news about that needs no follow-up (someone is fine, is doing well, liked a gift). person and person_own as above. text: what the speaker said about them, in the speaker's own words and script, at most eight words, with no name in it (ಚೆನ್ನಾಗಿದ್ದಾರೆ, doing well). Never repeat in news a person's matter that is already in followups. Use only what the memo says.",
    "- If the other person said they will call, visit, send or tell something on a certain day ('I will call you on Tuesday and tell you everything'), that day is event_date for the matter they will talk about, and ask is about what the speaker is waiting to hear from them.",
    "- A day belongs only to the person and matter it was said about. Never give one person's day to another person's entry.",
    "- If nothing needs a follow-up, followups is an empty list.",
    ...(known.length ? [`- People the speaker has talked about before, spelled this way: ${known.slice(0, 30).join(", ")}. If the memo means one of them, write person exactly like that.`] : []),
    ...(saved.length
      ? [
          `- Already saved for the speaker, each with its number: ${saved.map((x) => `#${x.id} ${x.person}, ${x.title}${x.date ? `, ${x.date}` : ", no day"}`).join("; ")}.`,
          "- replaces: if an entry in this memo is the SAME matter for the same person as one of those, now with a new day, time or detail (rescheduled, moved, postponed, 'it is on Tuesday now'), that number. 0 otherwise. A second, different matter for the same person replaces nothing.",
          "- cancelled: the numbers of saved things the memo says are cancelled or will not happen at all. Something moved to another day is not cancelled. A cancelled matter gets no entry in followups. Usually empty.",
        ]
      : ["- replaces is 0 and cancelled is empty."]),
    `Calendar where these people live (${theirTz}):`,
    calendarLines(nowMs, theirTz),
  ].join("\n");
  const out = await callTool<{ followups?: (Followup & { person_own?: string })[]; news?: (News & { person_own?: string })[]; cancelled?: unknown }>(env, system, transcript, "save_followups", "Save the follow-ups and the news found in the memo.", {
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
            told_by: { type: "string" },
            handled_by: { type: "string" },
            event_time: { type: "string" },
            call_time: { type: "string" },
            call_date: { type: "string" },
            call_part: { type: "string", enum: ["", "morning", "afternoon", "evening", "night"] },
            call_zone: { type: "string", enum: ["mine", "theirs"] },
            remind_in: { type: "integer" },
            replaces: { type: "integer" },
            repeat: { type: "string", enum: ["none", "weekly", "monthly", "yearly"] },
            kind: { type: "string", enum: ["", "pay", "stock"] },
            left: { type: "number" },
            per_day: { type: "number" },
          },
          required: ["person", "person_own", "relation", "title", "title_own", "ask_own", "event_date", "date_phrase", "ask", "tell", "evidence", "event_time", "call_time", "call_date", "call_part", "call_zone", "remind_in", "replaces", "repeat", "kind", "left", "per_day"],
        },
      },
      news: {
        type: "array",
        items: { type: "object", properties: { person: { type: "string" }, person_own: { type: "string" }, text: { type: "string" }, told_by: { type: "string" } }, required: ["person", "person_own", "text"] },
      },
      cancelled: { type: "array", items: { type: "integer" } },
    },
    required: ["followups", "news", "cancelled"],
  });
  // A name the speaker's own letters do not spell is rewritten from those letters, and a name
  // Kalaji already knows keeps the spelling it has.
  const nameOf = (e: { person: string; person_own?: string }): string => {
    const settled = tidyName(settleName(e.person, typeof e.person_own === "string" ? e.person_own : "", transcript)).slice(0, 40);
    const same = known.find((k) => k.toLowerCase() === settled.toLowerCase() || sameName(k, settled));
    if (same) return same;
    // "Mom", when the only mother Kalaji has heard of is Amma, is Amma.
    const kin = known.filter((k) => sameKin(k, settled));
    return kin.length === 1 ? kin[0] : settled;
  };
  const rawNews = (Array.isArray(out.news) ? out.news : []).filter((n) => n && typeof n.person === "string" && n.person.trim() && typeof n.text === "string" && n.text.trim() && grounded(n.text, transcript) && named(n, transcript));
  // The one who passed something on: a name the memo really has, and never the person the news is about.
  const toldBy = (e: { person: string; told_by?: unknown }): string => {
    const who = typeof e.told_by === "string" ? tidyName(e.told_by).slice(0, 40) : "";
    return who && who.toLowerCase() !== e.person.trim().toLowerCase() && (grounded(who, transcript) || known.some((k) => k.toLowerCase() === who.toLowerCase())) ? who : "";
  };
  // The note in square brackets that says who a memo is about is Kalaji's own, not something the speaker said about them.
  const ownNote = (/^\[[^\]]*\]\n/.exec(transcript)?.[0] ?? "").toLowerCase();
  const news = rawNews
    .filter((n) => !ownNote || !ownNote.includes(n.text.trim().toLowerCase().replace(/[.\s]+$/, "")))
    .slice(0, 6)
    .map((n) => ({ person: nameOf(n), text: n.text.trim().slice(0, 120), told_by: toldBy(n as { person: string; told_by?: unknown }) }));
  const raw = (out.followups ?? [])
    .filter((f) => f && typeof f.person === "string" && f.person.trim() && typeof f.title === "string" && f.title.trim())
    // Words in a script the memo never used are the model's translation, not the speaker's: then the English title has to come from the memo.
    .filter((f) => {
      const own = typeof f.title_own === "string" ? f.title_own : "";
      return (otherScript(own, transcript) ? grounded(f.title, transcript) : grounded(own, transcript)) && named(f, transcript);
    })
    .slice(0, 10);
  const everyone = [...raw, ...rawNews];
  // Someone else's matter pinned on a person is dropped when the model also gave it to its owner (Doddamma's
  // shoulder pain listed under Ajji as well), or when its sentence names someone else and this person is
  // simply reported fine. A matter listed once is otherwise kept even if it looks misplaced, since
  // "her X-ray" names nobody. If the model also had news of that person, the news stays.
  const lower = (x: unknown) => (typeof x === "string" ? x.trim().toLowerCase() : "");
  const stem = (x: string) => { const w = x.split(/\s+/)[0] ?? ""; return [...w].slice(0, Math.max(3, [...w].length - 2)).join(""); };
  const sameMatter = (a: (typeof raw)[number], b: { title_own?: unknown; title?: unknown; text?: unknown }) => {
    const mine = [lower(a.title_own).split(/[,;]/)[0].trim(), lower(oneMatter(tidyTitle(a.title)))].filter(Boolean);
    const theirs = [lower(b.title_own).split(/[,;]/)[0].trim(), typeof b.title === "string" ? lower(oneMatter(tidyTitle(b.title))) : "", lower(b.text)].filter(Boolean);
    return mine.some((m) => theirs.some((t) => m === t || (/[^\x00-\x7f]/.test(m) && stem(m).length >= 3 && stem(m) === stem(t))));
  };
  const other = (f: (typeof raw)[number], o: { person: string }) => o !== f && lower(o.person) !== lower(f.person);
  // Two people who each have a check-up on their own day have two matters, not one listed twice.
  const otherDay = (f: (typeof raw)[number], o: object) => { const d = lower((o as { event_date?: unknown }).event_date); return Boolean(lower(f.event_date)) && Boolean(d) && lower(f.event_date) !== d; };
  const alsoClaimed = (f: (typeof raw)[number]) => everyone.some((o) => other(f, o) && sameMatter(f, o) && !otherDay(f, o));
  const fineInNews = (f: (typeof raw)[number]) => rawNews.some((n) => lower(n.person) === lower(f.person) && isFine(n.text));
  for (let i = raw.length - 1; i >= 0; i--) {
    const whose = whoseMatter(raw[i], everyone, transcript);
    if (whose !== "mine" && (alsoClaimed(raw[i]) || (whose === "named" && fineInNews(raw[i])))) raw.splice(i, 1);
  }
  // The same for a day: it is taken off an entry when its sentence names someone else, or when someone else has it too.
  const dayAlsoClaimed = (f: (typeof raw)[number]) => raw.some((o) => other(f, o) && ((lower(o.date_phrase) !== "" && lower(o.date_phrase) === lower(f.date_phrase)) || (lower(o.event_date) !== "" && lower(o.event_date) === lower(f.event_date))));
  const followups: (Followup & { bare: boolean })[] = raw.map((f) => {
    const title = oneMatter(tidyTitle(f.title)).slice(0, 80);
    // A day the memo gave to someone else is dropped: the reminder then comes the next day, which is the safe mistake.
    const asks = (Array.isArray(f.ask) ? f.ask : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 1).map(withoutDay);
    // Something the speaker must do themselves ("tomorrow I have to email them, and after that talk to Anna")
    // is on the speaker's own day, which is said once for the whole list, so it is not checked against who was named where.
    const whoseDay = whoseWords(f, f.date_phrase ?? "", everyone, transcript);
    const dated = asks.length === 0 || whoseDay === "mine" || (whoseDay === "guessed" && !dayAlsoClaimed(f));
    const tell = (Array.isArray(f.tell) ? f.tell : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 3);
    // A date written out in full is used as written; a bare "Friday" is settled against the calendar.
    const givenDate = typeof f.event_date === "string" ? f.event_date.trim() : "";
    // The date must be in this entry's own words for the day.
    const eventDate = dated ? (writtenDate(givenDate, String(f.date_phrase ?? ""), nowMs, theirTz) ?? settleDate(givenDate, typeof f.date_phrase === "string" ? f.date_phrase : "", nowMs, theirTz)) : "";
    // A clock time they gave for their own call, or else the part of the day they gave for it.
    const part = { morning: "09:00", afternoon: "14:00", evening: "18:00", night: "20:30" }[String((f as { call_part?: unknown }).call_part)] ?? "";
    const callTime = typeof f.call_time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(f.call_time.trim()) ? f.call_time.trim() : part;
    const eventTime = typeof f.event_time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(f.event_time.trim()) ? f.event_time.trim() : "";
    // Tablets: the day they run out is arithmetic, so it is done here and not by the model.
    const left = Number((f as { left?: unknown }).left), perDay = Number((f as { per_day?: unknown }).per_day);
    const lasts = f.kind === "stock" && left > 0 && perDay > 0 && left / perDay <= 400 ? Math.floor(left / perDay) : null;
    const runsOut = lasts === null ? "" : addDays(ymd(localParts(nowMs, theirTz)), lasts);
    const kind = runsOut ? "stock" : f.kind === "pay" && eventDate ? "pay" : undefined;
    // "electricity bill due" is the electricity bill; "ten BP tablets left" are the BP tablets.
    // "eye hospital" on a day is a visit to it: "Today is Ajji's eye hospital visit" reads as a sentence.
    const placed = eventDate && /(hospital|clinic|doctor|dentist)$/i.test(title) ? `${title} visit` : title;
    const named = kind === "pay" ? title.replace(/\s+(due|payment due|due date)$/i, "") : kind === "stock" ? title.replace(/^(\d+|a few|some|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)\s+/i, "").replace(/\s+(left|remaining|running (out|low))$/i, "") : placed;
    // Someone else is seeing to it: the question is theirs, and it says whose matter it is.
    const whose = nameOf(f);
    const rawHandler = typeof (f as { handled_by?: unknown }).handled_by === "string" ? tidyName((f as { handled_by: string }).handled_by).slice(0, 40) : "";
    const handler = rawHandler && rawHandler.toLowerCase() !== whose.toLowerCase() && (grounded(rawHandler, transcript) || known.some((k) => k.toLowerCase() === rawHandler.toLowerCase())) ? rawHandler : "";
    const forHandler = asks[0] && asks[0].toLowerCase().includes(whose.toLowerCase()) ? asks[0]
      : kind === "pay" ? `Has ${whose}'s ${named} been paid?`
      : kind === "stock" ? `Have you got more of ${whose}'s ${named}?`
      : eventDate ? `How did ${whose}'s ${named} go?` : `How is ${whose}'s ${named} going?`;
    return {
      person: whose,
      relation: ["family", "friend", "other"].includes(f.relation) ? f.relation : "other",
      title: named,
      handled_by: handler || undefined,
      kind,
      event_date: runsOut || eventDate,
      date_phrase: dated && typeof f.date_phrase === "string" ? f.date_phrase.trim() : "",
      // For someone's health there is one right question, and it is not left to the model.
      // A payment and a supply have theirs too: has it been paid, is there more.
      ask: handler ? [forHandler] : kind === "pay" ? [asks[0] || `Has the ${named} been paid?`] : kind === "stock" ? [asks[0] || `Have you got more ${named}?`] : HEALTH.test(title) ? ["How are you feeling now?"] : asks,
      tell,
      evidence: typeof f.evidence === "string" ? f.evidence.trim().slice(0, 300) : "",
      told_by: toldBy(f as { person: string; told_by?: unknown }),
      call_time: callTime,
      call_date: typeof f.call_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.call_date.trim()) ? f.call_date.trim() : "",
      remind_in: delayOf(f.remind_in),
      // Which saved thing, if any, is settled below, once all the entries are known.
      replaces: Number.isInteger(Number(f.replaces)) ? Number(f.replaces) : 0,
      call_zone: f.call_zone === "theirs" ? "theirs" : "mine",
      repeat: f.repeat === "weekly" || f.repeat === "monthly" || f.repeat === "yearly" ? f.repeat : "none",
      // A second matter after a comma is cut off before the length is judged.
      // The speaker's own words are words they used. A title with letters of a script the note never used is the model's, and is dropped.
      title_own: typeof f.title_own === "string" && !otherScript(f.title_own, transcript) ? withoutDate(f.title_own.split(/[,;]/)[0]).slice(0, 60) : "",
      ask_own: typeof f.ask_own === "string" && asks.length && !otherScript(f.ask_own, transcript) && !HEALTH.test(title) && !/\p{Nd}/u.test(f.ask_own) && !namesADay(f.ask_own) ? f.ask_own.trim().slice(0, 160) : "",
      event_time: eventTime,
      // Nothing to ask, nothing to tell and no day: the model itself found nothing to do about it.
      bare: asks.length === 0 && tell.length === 0 && !eventDate && !callTime && !eventTime,
    };
  });
  // One entry per person, unless the memo gave that person two different days. The matter named first
  // is the main one; the day, and the question that goes with the day, come from the entry that has it.
  const merged: typeof followups = [];
  for (const f of followups) {
    const same = merged.filter((m) => m.person.toLowerCase() === f.person.toLowerCase());
    const twin = same.find((m) => !m.event_date || !f.event_date || m.event_date === f.event_date);
    if (!twin || (twin.repeat !== "none") !== (f.repeat !== "none")) {
      merged.push(f);
      continue;
    }
    const day = f.event_date && !twin.event_date;
    const health = HEALTH.test(twin.title);
    if (day) Object.assign(twin, { event_date: f.event_date, date_phrase: f.date_phrase, event_time: f.event_time || twin.event_time, repeat: f.repeat });
    if ((day || twin.ask.length === 0) && f.ask.length && !health) Object.assign(twin, { ask: f.ask, ask_own: f.ask_own });
    // The reminder comes on that day, so it has to name what happens that day. Someone unwell is still asked how they feel.
    if (day) Object.assign(twin, { title: f.title, title_own: f.title_own });
    twin.tell = [...new Set([...twin.tell, ...f.tell])].slice(0, 3);
    twin.call_time = twin.call_time || f.call_time;
    twin.call_date = twin.call_date || f.call_date;
    twin.replaces = twin.replaces || f.replaces;
    twin.remind_in = twin.remind_in || f.remind_in;
    twin.bare = twin.bare && f.bare;
  }
  followups.length = 0;
  followups.push(...merged.slice(0, 5));
  // "Ajji is well" filed as something to follow up is news, whatever the model called it: either the
  // words say she is fine, or the model had nothing to ask and listed her under news as well.
  // Something to ask or tell on a set day or at a set time is never mere news, whatever its words look like.
  const isNews = (f: Followup & { bare: boolean }) => !((f.event_date || f.call_time || f.event_time) && (f.ask.length || f.tell.length)) && (isFine(`${f.title_own ?? ""}`) || (!f.title_own && isFine(f.title)) || (f.bare && news.some((n) => n.person.toLowerCase() === f.person.toLowerCase())));
  for (const f of followups.filter(isNews)) news.push({ person: f.person, text: f.title_own || f.title, told_by: f.told_by ?? "" });
  const open: Followup[] = followups.filter((f) => !isNews(f)).map(({ bare: _bare, ...f }) => f);
  // A question for Appa never gives away that Akka told on him. If the model's question names her, a plain one takes its place.
  for (const f of open) {
    const who = (f.told_by ?? "").toLowerCase();
    // With someone else seeing to it, the question is for them, in English first: words meant for the person no longer fit.
    if (f.handled_by) {
      f.ask_own = "";
      continue;
    }
    if (who && [...f.ask, ...f.tell, f.ask_own ?? ""].some((x) => x.toLowerCase().includes(who))) Object.assign(f, { ask: ["How are you doing?"], tell: [], ask_own: "" });
  }
  // One note per person, however many times the model mentions them.
  const seen = new Set<string>();
  const once = news.filter((n) => !open.some((f) => f.person.toLowerCase() === n.person.toLowerCase()) && !seen.has(n.person.toLowerCase()) && Boolean(seen.add(n.person.toLowerCase())));
  // The model sometimes marks one thing as both moved and cancelled. The memo's own words settle it:
  // if it says cancelled, it is cancelled; otherwise it has moved.
  const saysCancelled = /cancel|called off|ರದ್ದ|रद्द|ரத்து|రద్దు|റദ്ദ/i.test(transcript);
  const saysMoved = /resched|postpon|prepon|moved|shifted|pushed|ಮುಂದ|आगे बढ़|தள்ளி|వాయిదా/i.test(transcript);
  const words = (x: string) => x.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 3);
  // What an entry takes the place of is not left to the model's number alone, which is sometimes the
  // wrong one of two things saved for the same person. It must be that person's, and the one whose
  // name fits best: 'doctor appointment' replaces the doctor's appointment, never the eye checkup.
  // If nothing fits and they have several things saved, nothing is replaced: a second entry is the safer mistake.
  for (const f of open) {
    const theirs = saved.filter((x) => samePerson(x.person, f.person));
    const asked = (f.replaces ?? 0) > 0;
    const wanted = asked || (saysMoved && Boolean(f.event_date));
    f.replaces = 0;
    if (!wanted || theirs.length === 0) continue;
    const mine = words(f.title);
    // With no word in the memo that says anything moved, the model's say-so is taken only for the very
    // same matter: a dentist appointment does not replace a doctor's appointment.
    if (!saysMoved && !saysCancelled) {
      const twin = theirs.filter((x) => { const w = words(x.title); return w.every((y) => mine.includes(y)) || mine.every((y) => w.includes(y)); });
      if (twin.length === 1) f.replaces = twin[0].id;
      continue;
    }
    const fit = theirs.map((x) => ({ x, n: words(x.title).filter((w) => mine.includes(w)).length })).sort((a, b) => b.n - a.n);
    if (fit[0].n > 0 && (fit.length === 1 || fit[0].n > fit[1].n)) f.replaces = fit[0].x.id;
    else if (theirs.length === 1) f.replaces = theirs[0].id;
  }
  // A cancellation is not left to the model's number alone either: "Akka's interview got cancelled" once
  // came back with the number of Amma's appointment. The matter must belong to someone the memo speaks of.
  // If the number points at somebody else, it is moved to the one saved matter of theirs that the memo's
  // words fit, and dropped when none does: leaving a thing saved is the safer mistake.
  const spoken = [...new Set([...open.map((f) => f.person), ...news.map((n) => n.person), ...saved.map((x) => x.person).filter((p) => new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu").test(transcript))])];
  const said = words([transcript, ...open.map((f) => f.title), ...news.map((n) => n.text)].join(" "));
  const whose = (id: number): number | null => {
    const x = saved.find((y) => y.id === id);
    if (!x) return null;
    if (spoken.length === 0 || spoken.some((p) => samePerson(p, x.person))) return id;
    const theirs = saved.filter((y) => spoken.some((p) => samePerson(p, y.person)));
    const fit = theirs.map((y) => ({ y, n: words(y.title).filter((w) => said.includes(w)).length })).sort((a, b) => b.n - a.n);
    if (fit.length > 0 && fit[0].n > 0 && (fit.length === 1 || fit[0].n > fit[1].n)) return fit[0].y.id;
    return theirs.length === 1 ? theirs[0].id : null;
  };
  const cancelled = [...new Set((Array.isArray(out.cancelled) ? out.cancelled : []).map((id) => whose(Number(id))).filter((id): id is number => id !== null && (saysCancelled || !open.some((f) => f.replaces === id))))];
  // The cancelled matter itself is not saved again as something to follow up.
  const gone = saved.filter((x) => cancelled.includes(x.id));
  const still = open.filter((f) => !gone.some((x) => x.id === f.replaces || (samePerson(x.person, f.person) && words(x.title).some((w) => words(f.title).includes(w)))));
  return { followups: still, news: once, cancelled };
}

function samePerson(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase() || sameName(a, b) || sameKin(a, b);
}

/**
 * Read the words printed on a photo of a bill or a payment notice.
 * Document AI (Sarvam Vision) works as a job: hand the picture over, wait until it has been read,
 * then collect the text in reading order. Returns "" when no words were found.
 */
export async function readPhoto(env: Env, image: Uint8Array, mime: string): Promise<string> {
  const headers = { "api-subscription-key": env.SARVAM_API_KEY };
  const form = new FormData();
  form.append("file", new Blob([image], { type: mime }), mime === "image/png" ? "photo.png" : "photo.jpg");
  // No language is named: left alone, it reads Indian scripts and the English beside them.
  form.append("output_format", "md");
  await charge(env);
  const made = await fetch(BASE + "/doc-ai/v1/job/parse", { method: "POST", headers, body: form });
  if (!made.ok) throw new Error(`Sarvam Document AI returned ${made.status}: ${(await made.text()).slice(0, 300)}`);
  const { job_id } = (await made.json()) as { job_id: string };

  // A single photo is read in about three seconds. Give it half a minute, then give up.
  let state = "pending";
  for (let i = 0; i < 20 && state !== "completed" && state !== "partially_completed"; i++) {
    await pause(1500);
    const res = await fetch(`${BASE}/doc-ai/v1/job/${job_id}/status`, { headers });
    if (!res.ok) continue;
    state = ((await res.json()) as { status?: string }).status ?? state;
    if (state === "failed" || state === "rejected") throw new Error(`Sarvam Document AI could not read the photo: ${state}`);
  }
  if (state !== "completed" && state !== "partially_completed") throw new Error("Sarvam Document AI took too long");

  const res = await fetch(`${BASE}/doc-ai/v1/job/${job_id}/results`, { headers });
  if (!res.ok) throw new Error(`Sarvam Document AI results returned ${res.status}`);
  const data = (await res.json()) as { documents?: { pages?: { blocks?: { text?: string; reading_order?: number }[] }[] }[] };
  const lines: string[] = [];
  for (const doc of data.documents ?? [])
    for (const page of doc.pages ?? [])
      for (const block of [...(page.blocks ?? [])].sort((a, b) => (a.reading_order ?? 0) - (b.reading_order ?? 0))) if (block.text?.trim()) lines.push(block.text.trim());
  return lines.join("\n").slice(0, 1500);
}

export interface Bill {
  /** What is to be paid, in two to four English words: electricity bill, health insurance premium. */
  title: string;
  /** The amount as printed, with its currency: "₹1,840". Empty if the paper gives none. */
  amount: string;
  /** The last day to pay, YYYY-MM-DD, or "" if the paper gives none. */
  due: string;
  /** The person named in the caption, if any. */
  person: string;
}

export interface Medicine {
  /** As printed, with its strength: "Telvas 40 mg". */
  name: string;
  /** How many days it lasts from the date on the paper. 0 when no dose is printed, so it cannot be counted. */
  days: number;
}

export interface Paper {
  bill: Bill | null;
  medicines: Medicine[];
  /** The person named in the caption, if any. */
  person: string;
  /** The date printed on the paper, YYYY-MM-DD, or "". */
  dated: string;
}

/**
 * What a photographed paper holds. Kalaji reads two kinds: a bill or payment notice (what, how much, by when),
 * and a printed prescription or pharmacy bill (each medicine and how long it lasts). Anything else is neither.
 */
export async function readPaper(env: Env, words: string, caption: string, nowMs: number, theirTz: string): Promise<Paper> {
  const out = await callTool<{ kind?: string; is_bill?: boolean; title?: string; amount?: string; due?: string; person?: string; date?: string; medicines?: { name?: string; quantity?: number; per_day?: number; days?: number }[] }>(
    env,
    [
      "Below are the words read from a photo, and the caption the sender wrote with it, which may be empty.",
      "- kind: 'bill' for a bill or a notice asking for a payment: electricity, water, gas, phone, internet, property tax, rent, school or hospital fees, an insurance premium, a loan instalment. 'medicines' for a doctor's printed prescription, or a pharmacy bill that lists the medicines bought. 'other' for anything else: a receipt for something else already paid, a ticket, a letter, a chat, a card.",
      "For kind 'bill':",
      "- title: what is to be paid, in two to four plain English words, with no company name and no amount: electricity bill, water bill, health insurance premium.",
      "- amount: the total to pay as printed, with its currency sign or word (₹1,840, Rs. 12,500). The amount due now, not arrears lines or the amount after the due date. Empty if none is printed.",
      "- due: the last day to pay without a penalty, as YYYY-MM-DD. Indian papers write day first: 05/01/2027 is 5 January 2027. Empty if none is printed. Never the bill date or the reading date.",
      "For kind 'medicines':",
      "- medicines: one entry per tablet or capsule, at most eight. name is as printed, with its strength, without Tab. or Cap. in front (Telvas 40 mg). quantity is how many were given or prescribed, 0 if not printed. per_day is how many are taken in a day, from the printed dose only: 1-0-1 is 2, 1-0-0 is 1, 1-1-1 is 3, OD or once daily is 1, BD or twice daily is 2, TDS is 3, once a week is 0.14; 0 if no dose is printed. days is for how many days it is prescribed, if printed (30 days is 30, 8 weeks is 56), else 0. Leave out syrups, drops, creams, inhalers and injections.",
      "- date: the date printed on the paper (the prescription date or the bill date) as YYYY-MM-DD, day first. Empty if none.",
      "For every kind:",
      "- person: ONLY the name or kinship word in the caption that says whose paper it is (\"Appa's electricity bill\" gives Appa, \"Ajji's medicines\" gives Ajji), in Latin letters. Empty if the caption names nobody. Never a name printed on the paper.",
      "Use only what is written. Never guess an amount, a date or a dose.",
      `Today is ${ymd(localParts(nowMs, theirTz))}.`,
    ].join("\n"),
    `Caption: ${caption || "(none)"}\nWords on the photo:\n${words}`,
    "read_paper",
    "Record what the paper holds.",
    {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["bill", "medicines", "other"] },
        title: { type: "string" },
        amount: { type: "string" },
        due: { type: "string" },
        date: { type: "string" },
        person: { type: "string" },
        medicines: { type: "array", items: { type: "object", properties: { name: { type: "string" }, quantity: { type: "number" }, per_day: { type: "number" }, days: { type: "number" } }, required: ["name", "quantity", "per_day", "days"] } },
      },
      required: ["kind", "title", "amount", "due", "date", "person", "medicines"],
    },
  );
  const person = typeof out.person === "string" && out.person.trim() && grounded(out.person.trim(), caption) ? tidyName(out.person.trim()).slice(0, 40) : "";
  const dated = typeof out.date === "string" && parseYmd(out.date.trim()) ? out.date.trim() : "";
  const flatWords = words.toLowerCase();

  let bill: Bill | null = null;
  if (out.kind === "bill" && typeof out.title === "string" && out.title.trim()) {
    // An amount or a date that is not on the paper is dropped.
    const digits = (x: string) => x.replace(/\D/g, "");
    const flat = digits(words);
    const printed = typeof out.amount === "string" && digits(out.amount).length > 0 && flat.includes(digits(out.amount.replace(/\.\d{1,2}\b/, "")));
    // "Rs. 1,840.00" is shown as ₹1,840: the paise are kept only when there are some.
    const amount = printed ? out.amount!.trim().replace(/\.00\b/, "").replace(/^(rs\.?|inr|₹)\s*/i, "₹").replace(/\s*\/-$/, "").slice(0, 24) : "";
    const due = typeof out.due === "string" && parseYmd(out.due.trim()) ? out.due.trim() : "";
    bill = { title: tidyTitle(out.title).slice(0, 60), amount, due, person };
  }

  // A medicine is kept only if its name is on the paper. How long it lasts is arithmetic, done here.
  const medicines: Medicine[] = [];
  if (out.kind === "medicines") {
    for (const m of Array.isArray(out.medicines) ? out.medicines.slice(0, 8) : []) {
      const name = typeof m?.name === "string" ? m.name.trim().replace(/^(tab|cap|tablet|capsule)s?\.?\s+/i, "").slice(0, 50) : "";
      const first = name.split(/\s+/)[0]?.toLowerCase() ?? "";
      if (first.length < 3 || !flatWords.includes(first)) continue;
      const quantity = Number(m.quantity), perDay = Number(m.per_day), days = Number(m.days);
      const lasts = days > 0 ? Math.floor(days) : quantity > 0 && perDay > 0 ? Math.floor(quantity / perDay) : 0;
      medicines.push({ name, days: lasts > 0 && lasts <= 400 ? lasts : 0 });
    }
  }
  return { bill, medicines, person, dated };
}

/** The bill on a photographed paper, or null when it is not one. */
export async function readBill(env: Env, words: string, caption: string, nowMs: number, theirTz: string): Promise<Bill | null> {
  return (await readPaper(env, words, caption, nowMs, theirTz)).bill;
}

/**
 * Before a visit to the doctor: which of the things noted about the person the doctor should hear.
 * The model answers with numbers only; the notes are shown in the words they were kept in.
 */
export async function forDoctor(env: Env, visit: string, notes: string[]): Promise<number[]> {
  if (notes.length === 0) return [];
  const out = await callTool<{ numbers?: unknown[] }>(
    env,
    [
      "Someone is about to see a doctor. Below is what the visit is for, and numbered things that were noted about that person in the last few weeks.",
      "Pick the ones a doctor should hear about: a symptom, pain, a fall, dizziness, a reaction to a medicine, sleep, appetite, weight, mood, a reading. At most three, the most important first.",
      "Leave out anything that is not about their health, anything that says they are fine, and anything that only repeats what the visit is for.",
      "Answer with the numbers only. An empty list if none qualifies.",
    ].join("\n"),
    `The visit: ${visit}\n${notes.map((n, i) => `${i + 1}. ${n}`).join("\n")}`,
    "pick_for_doctor",
    "Record which notes the doctor should hear.",
    { type: "object", properties: { numbers: { type: "array", items: { type: "integer" } } }, required: ["numbers"] },
  );
  return [...new Set((Array.isArray(out.numbers) ? out.numbers : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= notes.length).map((n) => n - 1))].slice(0, 3);
}

export interface Outcome {
  about_this: boolean;
  /** They have not asked yet, or the answer is not known yet. */
  waiting: boolean;
  summary: string;
  resolved: boolean;
  /** Something the answer set going (new tablets, physiotherapy), and one question to ask about it in a week. Empty if nothing did. */
  next_title: string;
  next_ask: string;
}

/** Read the reply to "how did it go?". It may be an answer, or it may be about something else entirely. */
export async function readOutcome(env: Env, about: string, said: string, kind?: Followup["kind"]): Promise<Outcome> {
  const system = [
    "Someone was asked how their check-in with a person about a matter went. Below is the matter and what they replied.",
    "Record only what they said. Never add facts.",
    "- about_this: true only if the reply is about that same person and that same matter. If they talk about a different person or a different matter, it is false.",
    "- summary: one short, plain English sentence of what they reported, written to them as 'you' (for example: You spoke to Ajji and the doctor said her eye is healing well.).",
    "- resolved: true only if they said the matter is over and needs no more check-ins.",
    "- next_title and next_ask: ONLY if the reply says something new has started or changed for that person because of this, and it goes on (new tablets, a changed dose, physiotherapy, two weeks of rest, a diet, a course that has begun). next_title names it in two to four English words (new tablets, physiotherapy). next_ask is one short, warm question to put to that person in a week, spoken to that person: it says 'you' and 'your', never 'she', 'her', 'he', 'his' or their name (How are the new tablets suiting you?). Both are empty strings when nothing new started, when all is simply well and over, or when the reply gives a date for the next thing (that is handled elsewhere). Use only what the reply says.",
    "- waiting: true if they have not managed to ask yet, could not reach the person, or the answer is still not known (results not out, no reply yet). False once they report anything the person said or what happened.",
    // A payment or a supply is finished only when it is paid or bought. "Not yet, he will go tomorrow" keeps it open.
    ...(kind === "pay" ? ["- This matter is a payment. waiting is true as long as the reply says it has not been paid yet, whatever else it says ('he will go tomorrow', 'she forgot'). Once the reply says it is paid, waiting is false and resolved is true. next_title and next_ask are empty."] : []),
    ...(kind === "stock" ? ["- This matter is a medicine or supply that is running out. waiting is true as long as the reply says they have not got more yet, whatever else it says. Once the reply says they have more, or no longer need it, waiting is false and resolved is true. next_title and next_ask are empty."] : []),
  ].join("\n");
  const out = await callTool<Partial<Outcome>>(env, system, `The matter: ${about}\nTheir reply: ${said}`, "record_outcome", "Record how the check-in went.", {
    type: "object",
    properties: {
      about_this: { type: "boolean" },
      summary: { type: "string" },
      resolved: { type: "boolean" },
      waiting: { type: "boolean" },
      next_title: { type: "string" },
      next_ask: { type: "string" },
    },
    required: ["about_this", "summary", "resolved", "waiting", "next_title", "next_ask"],
  });
  return {
    about_this: out.about_this !== false,
    summary: typeof out.summary === "string" ? out.summary.trim().slice(0, 300) : "",
    resolved: out.resolved === true,
    waiting: out.waiting === true && out.resolved !== true,
    next_title: typeof (out as { next_title?: unknown }).next_title === "string" ? String((out as { next_title?: unknown }).next_title).trim().slice(0, 60) : "",
    next_ask: typeof (out as { next_ask?: unknown }).next_ask === "string" ? String((out as { next_ask?: unknown }).next_ask).trim().slice(0, 160) : "",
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

/**
 * Care is not only appointments. News that goes on in someone's life (a garden, a new job, a class, a trip)
 * is worth one warm question a week later. Prism decides whether this news is of that kind; Sarvam 105B
 * then names it and words the question. Null when it is not, or when either call fails.
 */
export async function askLater(env: Env, person: string, text: string): Promise<{ title: string; ask: string } | null> {
  try {
    const data = await postJson<{ answers?: { ongoing?: { noul?: number } } }>(env, "/v2/systemone", {
      model: "sarvam-prism",
      state: `News about ${person}: ${text}`,
      questions: {
        ongoing: {
          type: "noul",
          instructions: "Is this something that goes on in this person's life, which someone who cares about them would enjoy asking about again in a week?",
          criteria: {
            true: "Something they have started, are doing or are looking forward to: a garden, a new job, a class, a hobby, a trip, a pet, a house being built, a recovery",
            false: "It only says they are fine or well, or reports something finished, or names nothing in particular",
          },
        },
      },
    });
    const p = data.answers?.ongoing?.noul;
    if (typeof p !== "number" || p < 0.6) return null;
    const out = await callTool<{ title?: string; ask?: string }>(
      env,
      [
        "Someone living far from a person they care about heard this news about them. In a week they will ask about it again.",
        "- title: two to four English words naming the thing as a noun phrase (vegetable garden, new job, music class). Use only what the news says.",
        "- ask: one short, warm question to put to that person in a week, in plain English, spoken to that person: it says 'you' and 'your', never 'she', 'her', 'he', 'his' or their name (How is the garden coming along?). Ask about the thing itself. Never add facts, never mention health unless the news does.",
      ].join("\n"),
      `News about ${person}: ${text}`,
      "ask_later",
      "Name the thing and word one question about it.",
      { type: "object", properties: { title: { type: "string" }, ask: { type: "string" } }, required: ["title", "ask"] },
    );
    const title = typeof out.title === "string" ? out.title.trim().slice(0, 60) : "";
    const ask = typeof out.ask === "string" ? out.ask.trim().slice(0, 160) : "";
    return title && ask ? { title, ask } : null;
  } catch (err) {
    if (err instanceof OverBudget) throw err;
    console.log("ask later failed", String(err).slice(0, 200));
    return null;
  }
}

// ---- Managed Agents: which one matter first ---------------------------------
//
// The code side of Sarvam's Cowork agent platform. The agent itself lives on Sarvam; its instructions
// and settings are in agent/AGENT.md and agent/agent.json, and scripts/agent.mjs creates it.
// It is given numbered matters with no names in them, and answers with one number.

const AGENTS = "https://chat.sarvamclaw.sarvam.ai";

/**
 * Ask the agent which of these matters to raise first this week. Returns its place in the list, or
 * null when there is no agent, it does not answer in time, or its answer is not one of the numbers.
 * The session is deleted afterwards, so nothing about the week stays with the agent.
 */
export async function pickFirst(env: Env, matters: string[]): Promise<number | null> {
  if (!env.WEEKLY_AGENT_ID || matters.length < 2) return null;
  const headers = { Authorization: `Bearer ${env.SARVAM_API_KEY}`, "X-Panja-Origin": "managed_agents", "content-type": "application/json" };
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(AGENTS + path, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Sarvam Managed Agents ${path} returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  };
  await charge(env);
  let session = "";
  try {
    session = (await post<{ id: string }>("/v1/conversations", { agentId: env.WEEKLY_AGENT_ID })).id;
    const turn = await post<{ responseId: string }>("/v1/responses", {
      id: session,
      agentId: env.WEEKLY_AGENT_ID,
      stream: false,
      message: { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: matters.map((m, i) => `${i + 1}. ${m}`).join("\n") }] },
    });
    // A turn takes about four seconds. Twenty are allowed, and then the summary goes out without the line.
    for (let i = 0; i < 13; i++) {
      await pause(1500);
      const res = await fetch(`${AGENTS}/v1/conversations/${session}/responses/${turn.responseId}`, { headers });
      if (!res.ok) continue;
      const got = (await res.json()) as { status?: string; output?: { role?: string; parts?: { type?: string; text?: string }[] }[] };
      if (got.status === "in_progress") continue;
      if (got.status !== "completed") return null;
      const said = (got.output ?? []).filter((o) => o.role === "assistant").flatMap((o) => o.parts ?? []).filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ");
      const n = Number(/\d+/.exec(said)?.[0] ?? "0");
      return n >= 1 && n <= matters.length ? n - 1 : null;
    }
    return null;
  } catch (err) {
    if (err instanceof OverBudget) throw err;
    console.log("weekly agent failed", String(err).slice(0, 200));
    return null;
  } finally {
    if (session) await fetch(`${AGENTS}/v1/conversations/${session}`, { method: "DELETE", headers }).catch(() => null);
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
    // Mayura covers eleven languages. Sarvam Translate covers all of them, in a formal register only.
    ...(FULL.has(lang) ? { model: "mayura:v1", mode: "code-mixed" } : { model: "sarvam-translate:v1" }),
  });
  return (data.translated_text ?? "").trim();
}

// ---- Corrections and register ------------------------------------------------

export type Tone = "" | "informal" | "formal";

/** Apply what the person said after tapping Change: a new date, a different question, how to address people. */
export async function reviseFollowup(env: Env, f: Followup, correction: string, nowMs: number, theirTz: string, homeTz = theirTz, plannedAt: number | null = null): Promise<{ followup: Followup; tone: Tone; isCorrection: boolean; changed: boolean }> {
  const here = localParts(nowMs, homeTz);
  const system = [
    "An assistant drafted the reminder below and the person asked for a change. Apply their correction and return the whole entry.",
    "- is_correction: true only if what they said changes this entry or how they want to be spoken to: a different day, a different time for the reminder, name, question or wording. False if it is a remark about some other person or matter, small talk, or news that needs no reminder (for example 'Thatha is fine'). When false, return the entry unchanged.",
    "- Change only what they ask. Keep every other field exactly as it is.",
    "- If they dislike a question or ask for something else, put a different short, warm English question about the same matter in its place, so the number of questions stays the same. Never invent facts.",
    "- A request about how to address people changes tone only: leave the questions as they are.",
    "- If they give the person's name, use it, in Latin letters.",
    "- If they move the day, set event_date from the calendar below.",
    "- remind_time: ONLY if they ask to be reminded at a clock time ('at 3:37', 'remind me at six'), that time as 24-hour HH:MM on their own clock. A part of the day counts ('in the evening', 'tomorrow morning', ಸಂಜೆ): morning 09:00, afternoon 14:00, evening 18:00, night 20:30. Empty string otherwise.",
    "- remind_date: ONLY if they name the day for the reminder ('tomorrow evening', 'on Saturday'), that date as YYYY-MM-DD from the calendar below. Empty string otherwise.",
    "- remind_in: ONLY if they ask to be reminded after a delay ('in ten minutes', 'in 10 seconds', 'after an hour'), that delay in seconds. Otherwise 0.",
    "- If they say the reminder comes too late or ask why it waits ('it is 3:35, why would you wait till 4:05?'), they want it now: remind_in is 60 and remind_time is empty. The time they are complaining about is never remind_time.",
    `It is now ${String(here.h).padStart(2, "0")}:${String(here.mi).padStart(2, "0")} on their own clock.`,
    "- tone: 'informal' if they ask to be addressed, or to address the other person, with the informal singular (ನೀನು, तुम, तू, நீ, నువ్వు) instead of the respectful form; 'formal' if they ask for the respectful form; otherwise an empty string.",
    `Calendar where the person lives (${theirTz}):`,
    calendarLines(nowMs, theirTz),
  ].join("\n");
  const out = await callTool<{ is_correction?: boolean; person?: string; title?: string; event_date?: string; ask?: string[]; tell?: string[]; tone?: string; remind_time?: string; remind_date?: string; remind_in?: unknown }>(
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
        remind_time: { type: "string" },
        remind_date: { type: "string" },
        remind_in: { type: "integer" },
      },
      required: ["is_correction", "person", "title", "event_date", "ask", "tell", "tone", "remind_time", "remind_date", "remind_in"],
    },
  );
  const strings = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).slice(0, 2) : fallback);
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(typeof out.remind_time === "string" ? out.remind_time.trim() : "");
  // A day named for the reminder, with its time or at ten if none was given; a time alone is the next time it comes round.
  // "In the evening", said of a reminder already set for Saturday, means Saturday evening.
  const planned = plannedAt ? localParts(plannedAt, homeTz) : null;
  const later = planned && clock && `${planned.y}-${planned.m}-${planned.d}` !== `${here.y}-${here.m}-${here.d}` ? planned : null;
  const day = parseYmd(typeof out.remind_date === "string" ? out.remind_date.trim() : "") ?? later;
  const onDay = day ? Math.round((zonedToUtc(day.y, day.m, day.d, clock ? Number(clock[1]) : 10, clock ? Number(clock[2]) : 0, homeTz) - nowMs) / 1000) : 0;
  const remindIn = delayOf(out.remind_in) || (onDay > 0 ? onDay : clock ? secondsUntil(Number(clock[1]), Number(clock[2]), nowMs, homeTz, /\b(a\.?m\.?|morning)\b/i.test(correction)) : 0);
  const tone: Tone = out.tone === "informal" || out.tone === "formal" ? out.tone : "";
  const followup: Followup = {
      ...f,
      remind_in: remindIn,
      person: typeof out.person === "string" && out.person.trim() ? out.person.trim().slice(0, 40) : f.person,
      title: typeof out.title === "string" && out.title.trim() ? out.title.trim().slice(0, 80) : f.title,
      title_own: typeof out.title === "string" && out.title.trim() && out.title.trim() !== f.title ? "" : f.title_own,
      event_date: typeof out.event_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(out.event_date.trim()) ? out.event_date.trim() : f.event_date,
      ask: strings(out.ask, f.ask),
      ask_own: JSON.stringify(strings(out.ask, f.ask)) === JSON.stringify(f.ask) ? f.ask_own : "",
      tell: strings(out.tell, f.tell),
  };
  const matter = (x: Followup) => JSON.stringify([x.person, x.title, x.event_date, x.ask, x.tell]);
  return { followup, tone, isCorrection: out.is_correction !== false, changed: remindIn > 0 || tone !== "" || matter(followup) !== matter(f) };
}

/** A delay in seconds as the model gave it: a whole number, at least a moment and at most a week. */
function delayOf(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 7 * 24 * 3600) : 0;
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
      "Someone sent a short message to an assistant that keeps track of people they care about. Decide whether they are saying that they are about to call, visit or talk to a person right now and want to be reminded what to ask. A message that reports news, mentions a future event, or asks for a reminder to be added, set or changed ('add a reminder to call Amma', 'remind me to ask her') is NOT that. person: the one they name, never a name taken from these instructions: the name or kinship word in Latin letters with no case ending (ಅಮ್ಮನಿಗೆ becomes Amma), or empty.",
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

/** A question about Kalaji itself, answered from the facts given and nothing else. Null if the facts do not cover it. */
export async function answerQuestion(env: Env, question: string, facts: string): Promise<string | null> {
  const out = await callTool<{ known?: boolean; answer?: string }>(
    env,
    [
      "You are Kalaji, a Telegram bot that tells people what to ask their family after a call home, and asks them later how it went.",
      "Someone typed the message below. If it is a question about how to use you, answer it in one or two short, plain sentences, using only the facts below. Write commands exactly as the facts do. Promise nothing the facts do not say.",
      "If it is not a question about you, or the facts do not answer it, known is false and answer is empty.",
      "Facts:",
      facts,
    ].join("\n"),
    question,
    "answer",
    "Answer the question, or say it is not covered.",
    { type: "object", properties: { known: { type: "boolean" }, answer: { type: "string" } }, required: ["known", "answer"] },
  );
  return out.known && typeof out.answer === "string" && out.answer.trim() ? out.answer.trim().slice(0, 400) : null;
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
  // Refused before any call is made: the reminder then goes out as text.
  if (LANGUAGES[lang] && !canSpeak(lang)) throw new Error(`no voice for ${lang}`);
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
