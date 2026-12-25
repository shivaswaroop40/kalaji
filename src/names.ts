/**
 * Names. The model is asked to write each person's name in Latin letters, and for kinship words it
 * does that well (Amma, Thatha). For a proper name it guesses: ತನುಷ್ has come back as Tunu, Tinesh
 * and Tanush for the same memo. A name is how Kalaji knows two memos are about one person, so it is
 * checked here against the letters the speaker actually used, and rewritten from them when it disagrees.
 *
 * The check is deliberately forgiving, and the rewrite is done for Kannada only. A stricter check
 * did harm: it turned a correct Baba, Suresh or Krishna into something no one is called. Letters
 * settle a Latin spelling far less than they seem to (Tamil has one letter for k and g; Hindi leaves
 * vowels unwritten; Aunty is ಆಂಟಿ), so in every other script the model's spelling is kept.
 */

// The nine big Indian scripts are laid out alike in Unicode: the same letter sits at the same place in each block.
const BLOCKS = [0x0900, 0x0980, 0x0a00, 0x0a80, 0x0b00, 0x0b80, 0x0c00, 0x0c80, 0x0d00];
// Tamil, Telugu, Kannada and Malayalam write every vowel they say. The northern scripts leave some unsaid.
const SPELLS_VOWELS = new Set([0x0b80, 0x0c00, 0x0c80, 0x0d00]);

const VOWELS: Record<number, string> = { 0x05: "a", 0x06: "a", 0x07: "i", 0x08: "i", 0x09: "u", 0x0a: "u", 0x0b: "ri", 0x0e: "e", 0x0f: "e", 0x10: "ai", 0x12: "o", 0x13: "o", 0x14: "au" };
const SIGNS: Record<number, string> = { 0x3e: "a", 0x3f: "i", 0x40: "i", 0x41: "u", 0x42: "u", 0x43: "ri", 0x46: "e", 0x47: "e", 0x48: "ai", 0x4a: "o", 0x4b: "o", 0x4c: "au" };
const CONSONANTS: Record<number, string> = {
  0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "n", 0x1a: "ch", 0x1b: "chh", 0x1c: "j", 0x1d: "jh", 0x1e: "n",
  0x1f: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n", 0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n", 0x29: "n",
  0x2a: "p", 0x2b: "ph", 0x2c: "b", 0x2d: "bh", 0x2e: "m", 0x2f: "y", 0x30: "r", 0x31: "r", 0x32: "l", 0x33: "l", 0x34: "zh",
  0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
};
const VIRAMA = 0x4d;
const ANUSVARA = 0x02;
const VISARGA = 0x03;
const NUKTA = 0x3c;
// With a dot under it a letter is another sound: ज़ is z, फ़ is f, ड़ and ढ़ are flapped r sounds usually spelled d.
const DOTTED: Record<number, string> = { 0x1c: "z", 0x2b: "f", 0x21: "d", 0x22: "dh" };
// Malayalam's bare final consonants.
const CHILLU: Record<number, string> = { 0x7a: "n", 0x7b: "n", 0x7c: "r", 0x7d: "l", 0x7e: "l", 0x7f: "k" };

function blockOf(cp: number): number | null {
  for (const b of BLOCKS) if (cp >= b && cp < b + 0x80) return b;
  return null;
}

export function hasIndianScript(s: string): boolean {
  return /[\u0900-\u0d7f]/.test(s);
}

/** A word in an Indian script, written the way Indian English usually spells it: ತನುಷ್ is Tanush, दादी is Dadi. */
export function romanize(word: string): string {
  // Assamese ৰ and ৱ sit outside the shared layout; they are the r and v of the Bengali block.
  const cps = [...word.normalize("NFC")].map((c) => c.codePointAt(0)!).map((cp) => (cp === 0x09f0 ? 0x09b0 : cp === 0x09f1 ? 0x09b5 : cp));
  let out = "";
  for (let i = 0; i < cps.length; i++) {
    const block = blockOf(cps[i]);
    if (block === 0x0d00 && CHILLU[cps[i] - block]) {
      out += CHILLU[cps[i] - block];
      continue;
    }
    if (block === null) {
      if (/[a-z]/i.test(String.fromCodePoint(cps[i]))) out += String.fromCodePoint(cps[i]).toLowerCase();
      continue;
    }
    const at = cps[i] - block;
    const after = (j: number) => (j < cps.length && blockOf(cps[j]) === block ? cps[j] - block : -1);
    const dotted = CONSONANTS[at] !== undefined && after(i + 1) === NUKTA;
    if (dotted) i++;
    const next = after(i + 1);
    if (CONSONANTS[at]) {
      out += dotted ? (DOTTED[at] ?? CONSONANTS[at]) : CONSONANTS[at];
      if (next === VIRAMA) i++;
      else if (SIGNS[next]) {
        out += SIGNS[next];
        i++;
      } else if (SPELLS_VOWELS.has(block) || next !== -1) out += "a"; // a northern word drops the last, unwritten "a": राम is Ram
    } else if (VOWELS[at]) out += VOWELS[at];
    else if (at === ANUSVARA) out += next === -1 || /^[pbmsh]/.test(CONSONANTS[next] ?? "") ? "m" : "n"; // Narasimha, Hamsa
    else if (at === VISARGA) out += "h";
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const JOINERS = /[\u200c\u200d]/g;
const cps = (w: string): number => [...w].length;

/** What Kannada hangs on the end of a name: ಅಮ್ಮನಿಗೆ, ಅಮ್ಮನಿಂದ, ಅಜ್ಜಿಯವರ, ತನುಷ್‌ಗೆ. Longest first. */
export const KANNADA_ENDINGS = [
  "ನಿಗೋಸ್ಕರ", "ಗೋಸ್ಕರ", "ನಿಗಾಗಿ", "ಗಾಗಿ", "ನವರಿಗೆ", "ಯವರಿಗೆ", "ನವರು", "ಯವರು", "ನವರ", "ಯವರ", "ನನ್ನು", "ಯನ್ನು", "ಳನ್ನು", "ನಲ್ಲಿ", "ಯಲ್ಲಿ",
  "ನಿಂದ", "ಯಿಂದ", "ರಿಂದ", "ಳಿಂದ", "ನಿಗೂ", "ನಿಗೆ", "ಳಿಗೆ", "ರಿಗೆ", "ಂಗೆ", "ಂದು", "ನದು", "ಯದು", "ಳದು", "ದು", "ಗೆ", "ಗೂ", "ನೂ", "ನು",
].sort((a, b) => cps(b) - cps(a));
// A single letter is an ending too (ಅಮ್ಮನ, ಅಜ್ಜಿಯ), but also the last letter of many names (ಅರ್ಜುನ), so it is only ever tried, never cut off blindly.
const LOOSE_ENDINGS = [...KANNADA_ENDINGS, "ನ", "ಯ", "ಳ", "ರ"];
// Words that stand beside a name and are no part of it.
const BESIDE = new Set(["ನನ್ನ", "ನಮ್ಮ", "ನಮ್", "ಜೊತೆ", "ಜತೆ", "ಹತ್ರ", "ಹತ್ತಿರ", "ಅವರ", "ಅವರಿಗೆ", "ಅವರು", "ಅವರದು", "ಅವರಿಂದ", "ಗೆ", "ಕಡೆ", "ಬಗ್ಗೆ", "friend", "ಫ್ರೆಂಡ್"]);

/** Kinship words, and how they are usually written in English. For these nothing is left to guessing. */
const KIN: Record<string, string> = {
  ಅಮ್ಮಮ್ಮ: "Ammamma", ಚಿಕ್ಕಮ್ಮ: "Chikkamma", ದೊಡ್ಡಮ್ಮ: "Doddamma", ಚಿಕ್ಕಪ್ಪ: "Chikkappa", ದೊಡ್ಡಪ್ಪ: "Doddappa", ಅತ್ತಿಗೆ: "Attige",
  ಅಮ್ಮ: "Amma", ಅಪ್ಪ: "Appa", ಅಜ್ಜಿ: "Ajji", ಅಜ್ಜ: "Ajja", ತಾತ: "Thatha", ಅತ್ತೆ: "Atte", ಮಾವ: "Maava", ಅಕ್ಕ: "Akka", ಅಣ್ಣ: "Anna",
  ತಮ್ಮ: "Thamma", ತಂಗಿ: "Thangi", ಸೊಸೆ: "Sose", ಅಳಿಯ: "Aliya", ಭಾವ: "Bhaava",
};
const KIN_WORDS = Object.keys(KIN).sort((a, b) => cps(b) - cps(a));

/**
 * The kinship word a Kannada word begins with: ಅಜ್ಜಿಗೆ, ಅಮ್ಮನಿಂದ, ನಮ್ಮಜ್ಜಿ, and ಅಜ್ಜಿದೇನೋ too. `plain` says
 * whether what follows is nothing or a plain ending, so that the word can be nothing else.
 */
function kinOf(word: string): { name: string; plain: boolean } | null {
  const forms = [word];
  for (const mine of ["ನಮ್ಮ", "ನನ್ನ"]) if (word.startsWith(mine) && word.length > mine.length) forms.push("ಅ" + word.slice(mine.length));
  for (const w of forms) {
    for (const k of KIN_WORDS) {
      if (!w.startsWith(k)) continue;
      const rest = w.slice(k.length);
      // A vowel sign or a joined letter straight after makes it another word: ಅಜ್ಜ is not in ಅಜ್ಜಿ, nor ಅಮ್ಮ in ಅಮ್ಮು.
      if (/^[\u0cbe-\u0ccd]/.test(rest)) continue;
      return { name: KIN[k], plain: rest === "" || LOOSE_ENDINGS.includes(rest) };
    }
  }
  return null;
}

/** The word with each ending it could be carrying taken off, itself included. */
function stems(word: string, endings: string[]): string[] {
  const out = [word];
  for (const e of endings) if (word.endsWith(e) && cps(word) - cps(e) >= 2) out.push(word.slice(0, word.length - e.length));
  return out;
}

/**
 * A spelling taken apart: its consonants, and the vowels that sit before each one and after the last.
 * Spelling habits that do not change the name are folded away: th and t, g and k, sh and s, a doubled
 * letter, a nasal before another consonant (Hamsa, Hansa), the w in Gowri.
 */
interface Shape {
  cons: string[];
  vows: string[];
}
function shapes(latin: string, guess: boolean): Shape[] {
  let s = latin.toLowerCase().replace(/[^a-z]/g, "").replace(/([a-z])\1+/g, "$1").replace(/ao$/, "av");
  // English spelling: the c of Alice and Francis is an s.
  if (guess) s = s.replace(/c(?=[eiy])/g, "s");
  s = s.replace(/chh|ch/g, "C").replace(/sh/g, "s").replace(/zh/g, "l").replace(/ph/g, "p").replace(/([kgtdbj])h/g, "$1");
  s = s.replace(/f/g, "p").replace(/z/g, "j").replace(/q/g, "k").replace(/x/g, "ks").replace(/c/g, "k").replace(/d/g, "t").replace(/b/g, "p");
  const isVowel = (ch: string | undefined) => ch !== undefined && "aeiouy".includes(ch);
  // Letters English reads two ways are tried both ways: the ch of Michael and of Chethan, the g of George and of Girish.
  let spellings = [""];
  for (const ch of s) {
    const ways = ch === "C" ? (guess ? ["c", "k"] : ["c"]) : ch === "g" ? (guess ? ["k", "c"] : ["k"]) : ch === "j" ? ["c"] : [ch];
    spellings = spellings.flatMap((sp) => ways.map((w) => sp + w)).slice(0, 16);
  }
  return spellings.map((sp) => {
    const cons: string[] = [];
    const vows: string[] = [""];
    for (let i = 0; i < sp.length; i++) {
      const ch = sp[i];
      // "w" after a vowel and not before one is part of the vowel (Gowri, Sowmya, Lawyer); "y" always is; a lone "h" is breath.
      const glide = ch === "w" && isVowel(sp[i - 1]) && (!isVowel(sp[i + 1]) || sp[i + 1] === "y");
      if (isVowel(ch) || glide) vows[vows.length - 1] += glide ? "u" : ch;
      else if (ch === "h") continue;
      else {
        let c = ch === "w" ? "v" : ch;
        const next = sp.slice(i + 1).replace(/^h/, "")[0];
        if ((c === "m" || c === "n") && next !== undefined && !isVowel(next) && next !== c) c = "N";
        if (cons.length && cons[cons.length - 1] === c && vows[vows.length - 1] === "") continue;
        cons.push(c);
        vows.push("");
      }
    }
    return { cons, vows };
  });
}

/** The sounds a run of vowels may stand for. */
function sounds(v: string, english: boolean): Set<string> {
  const out = new Set<string>();
  for (const ch of v) {
    if (ch === "a") out.add("A");
    else if (ch === "e" || ch === "i" || ch === "y") out.add("I");
    else {
      out.add("U");
      // English habits: the u of Mummy and the o of John are "a".
      if (english) out.add("A");
    }
  }
  return out;
}
const share = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

/**
 * Do the two spell one name? The consonants must be the same. Vowels are given room, since English
 * spelling takes it (Sir is ಸರ್, David is ಡೇವಿಡ್): one may differ in a name of two consonants or more.
 * The last vowel is held to: Ajja is not ಅಜ್ಜಿ.
 */
function sameShape(name: Shape, word: Shape): boolean {
  const n = name.cons.length;
  // A nasal before a consonant is written either way (Hamsa, Hansa), and English hides which it is (James is ಜೇಮ್ಸ್).
  const nasal = (c: string) => c === "m" || c === "n" || c === "N";
  const alike = (a: string, b: string) => a === b || (nasal(a) && nasal(b) && (a === "N" || b === "N"));
  if (n !== word.cons.length || !name.cons.every((c, i) => alike(c, word.cons[i]))) return false;
  let off = 0;
  for (let i = 0; i <= n; i++) {
    const a = name.vows[i];
    const b = word.vows[i];
    if (i === n) {
      // An unwritten last vowel is the short "a" (Ramesh for ರಮೇಶ) or a silent letter (Uncle); nothing else.
      if (a && b) {
        if (!share(sounds(a, false), sounds(b, false))) return false;
      } else if (!a && b && [...sounds(b, false)].some((x) => x !== "A")) return false;
    } else if (i === 0) {
      if (Boolean(a) !== Boolean(b) || (a && !share(sounds(a, false), sounds(b, false)))) off++;
    } else if (a && b && !share(sounds(a, true), sounds(b, false))) off++;
  }
  return off <= (n >= 2 ? 1 : 0);
}

// English titles the model writes its own way whatever the Kannada letters are.
const TITLES = new Set(["dr", "doctor", "sir", "madam", "mam", "maam", "miss", "teacher", "sister", "brother", "boss", "manager", "driver", "lawyer", "owner", "principal", "nurse", "professor"]);

const KANNADA = 0x0c80;
const isKannada = (s: string): boolean => {
  const first = [...s].map((c) => c.codePointAt(0)!).find((cp) => blockOf(cp) !== null);
  return first !== undefined && blockOf(first) === KANNADA;
};
/** The words of person_own that are the name itself, joiners taken out. */
function nameWords(own: string): string[] {
  const words = own.replace(JOINERS, "").trim().split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !BESIDE.has(w.toLowerCase()));
  return kept.length ? kept : words;
}

/**
 * Does the Latin name fit the word the speaker used? Only Kannada is judged: in any other script
 * the answer is yes. A kinship word must be that kinship word. Any other name has only to be a
 * fair spelling of the word, or of the word without one of the endings it could be carrying.
 */
export function fitsScript(latin: string, own: string): boolean {
  if (!isKannada(own)) return true;
  // Nothing in Latin letters to judge: the name has to be made from the speaker's word.
  if (!/[a-z]/i.test(latin)) return false;
  const parts = latin.trim().split(/\s+/);
  const names = [latin, ...(parts.length > 1 ? parts : [])];
  const words = nameWords(own);
  if (names.some((n) => TITLES.has(n.toLowerCase().replace(/[^a-z]/g, "")))) return true;
  return [words.join(""), ...(words.length > 1 ? words : [])].some((word) => {
    const kin = kinOf(word);
    if (kin && names.some((n) => sameName(n, kin.name))) return true;
    if (kin?.plain) return false;
    if (!hasIndianScript(word)) return true;
    const spelt = stems(word, LOOSE_ENDINGS).flatMap((w) => shapes(romanize(w), false));
    return names.some((n) => shapes(n, true).some((a) => spelt.some((b) => sameShape(a, b))));
  });
}

/** The name in a Kannada word, with its ending taken off where that can be done safely. */
function bareForm(word: string, raw: string, memoWords: Set<string>): string {
  const kin = kinOf(word);
  if (kin) return kin.name;
  // A form of the word that stands on its own elsewhere in the memo is the surest: ತನುಷ್ beside ತನುಷ್‌ಗೆ.
  const loose = stems(word, LOOSE_ENDINGS).slice(1).filter((w) => cps(w) >= 3 && memoWords.has(w));
  if (loose.length) return romanize(loose.sort((a, b) => cps(a) - cps(b))[0]);
  for (const e of KANNADA_ENDINGS) {
    if (!word.endsWith(e)) continue;
    const stem = word.slice(0, word.length - e.length);
    // ಬಿಂದು and ಸಿದ್ದು are whole names: what is left must not end in a nasal dot, nor in half of a doubled letter.
    const half = stem.endsWith("\u0ccd") && !new RegExp(`${stem}[\\u200c\\u200d]`).test(raw);
    if (cps(stem) >= 3 && !stem.endsWith("\u0c82") && !half) return romanize(stem);
  }
  return romanize(word);
}

/**
 * The name to store for a person. `latin` is the model's spelling, `own` is the word it says the
 * speaker used, and `transcript` is what was said.
 */
export function settleName(latin: string, own: string, transcript: string): string {
  const given = latin.trim();
  const word = own.trim();
  if (!word) return given;
  // The speaker's own Latin spelling wins: "Rohanಗೆ" is Rohan, "Rohan's" is Rohan.
  const typedAll = (word.match(/[A-Za-z][A-Za-z.'’-]+/g) ?? []).map((w) => w.replace(/['’]s$/i, ""));
  const typed = /^[A-Za-z]/.test(word) ? typedAll[0] : undefined;
  if (typed) {
    // "Lakeview Travels ge" already holds the name given: nothing to settle. Nor when the typed word is
    // the name with an ending on it: "tatange" is Thatha.
    if (word.toLowerCase().includes(given.toLowerCase()) || typedAll.some((w) => sameName(given, w) || (nameKey(given).length >= 3 && nameKey(w).startsWith(nameKey(given))))) return given;
    return typed.length >= 2 ? typed : given;
  }
  if (fitsScript(given, word)) return given;
  // Rebuild it from the speaker's letters.
  const memoWords = new Set(transcript.split(/[^\p{L}\p{M}\u200c\u200d]+/u).map((w) => w.replace(JOINERS, "")));
  const rebuilt = nameWords(word)
    .filter(hasIndianScript)
    .map((w) => bareForm(w, word, memoWords))
    .filter(Boolean)
    .join(" ");
  return rebuilt.length >= 3 ? rebuilt : given;
}

/** A spelling with the habits taken out that never change who is meant: Thatha and Tata, Sowmya and Saumya, Laxmi and Lakshmi. */
function nameKey(x: string): string {
  return x
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/x/g, "ks")
    .replace(/ow|ou|au/g, "o")
    .replace(/chh/g, "ch")
    .replace(/([kgtdpbjs])h/g, "$1")
    .replace(/w/g, "v")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/([^aeiou])ru/g, "$1ri")
    .replace(/([aeiou])h$/, "$1")
    .replace(/(.)\1+/g, "$1");
}

/**
 * Two spellings of one name: Tanush and Tanus, Paatti and Patti, Thatha and Tata. Sounds that make
 * a different name stay apart: Papa is not Baba, Amma is not Anna, Dadi is not Daddy.
 */
export function sameName(a: string, b: string): boolean {
  const x = nameKey(a);
  return x.length >= 2 && x === nameKey(b);
}

/** One relative under the words different homes use. Only close family, where a word can mean one person. */
const KIN_GROUPS = [
  ["mom", "mum", "mummy", "mommy", "mother", "mamma", "mama", "amma", "ammi", "maa", "ma", "aai", "thayi"],
  ["dad", "daddy", "father", "papa", "pappa", "appa", "nanna", "baba", "abba", "tande", "pitaji"],
];

/** "Mom" and "Amma" are the same person; "my mom" too. Grandparents are left out: a family has two of each. */
export function sameKin(a: string, b: string): boolean {
  const word = (x: string) => x.trim().toLowerCase().replace(/^(my|our)\s+/, "");
  return KIN_GROUPS.some((g) => g.includes(word(a)) && g.includes(word(b)));
}
