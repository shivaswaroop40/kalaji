import { localParts, parseYmd } from "./time";

/**
 * A day and a time, said the way a person would say it in their own language:
 * "tomorrow at 12:15 pm", "ನಾಳೆ ಮಧ್ಯಾಹ್ನ 12:15ಕ್ಕೆ", "कल दोपहर 12:15 बजे".
 *
 * The words are tables in this file, not `Intl`: the Worker's locale data is not documented,
 * and an unsupported locale falls back silently to English or to a stub. Kannada, Hindi, Tamil
 * and Telugu were composed by hand. The other tables take their month, weekday and
 * today/tomorrow words from CLDR 49. Languages with no table here get English.
 */

type Form = "sentence" | "label";
type Kind = "rel" | "wd" | "date";

interface Words {
  /** yesterday, today, tomorrow */
  rel: [string, string, string];
  /** Sunday first */
  wd: string[];
  /** January first */
  mo: string[];
  /** morning, afternoon, evening, night. Without it the clock says am or pm. */
  part?: [string, string, string, string];
  monthFirst?: boolean;
  clock?: (h: number, mi: number, sentence: boolean) => string;
  date?: (d: number, m: number, y: number, sentence: boolean) => string;
  join?: (kind: Kind, day: string, time: string, sentence: boolean) => string;
}

/** 04:00–11:59 morning, 12:00–15:59 afternoon, 16:00–19:59 evening, the rest night. */
const partOf = (h: number): number => (h >= 4 && h < 12 ? 0 : h >= 12 && h < 16 ? 1 : h >= 16 && h < 20 ? 2 : 3);
const h12 = (h: number): number => h % 12 || 12;
const mm = (mi: number): string => String(mi).padStart(2, "0");
const EN_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const EN: Words = {
  rel: ["yesterday", "today", "tomorrow"],
  wd: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  mo: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  clock: (h, mi) => `${h12(h)}${mi ? ":" + mm(mi) : ""} ${h < 12 ? "am" : "pm"}`,
  date: (d, m, y, s) => `${d} ${s ? EN.mo[m - 1] : EN_SHORT[m - 1]}${y ? " " + y : ""}`,
  join: (kind, day, time, s) => (s ? `${kind === "rel" ? day : "on " + day}${time ? " at " + time : ""}` : `${day[0].toUpperCase() + day.slice(1)}${time ? ", " + time : ""}`),
};

const KN: Words = {
  rel: ["ನಿನ್ನೆ", "ಇವತ್ತು", "ನಾಳೆ"],
  wd: ["ಭಾನುವಾರ", "ಸೋಮವಾರ", "ಮಂಗಳವಾರ", "ಬುಧವಾರ", "ಗುರುವಾರ", "ಶುಕ್ರವಾರ", "ಶನಿವಾರ"],
  mo: ["ಜನವರಿ", "ಫೆಬ್ರವರಿ", "ಮಾರ್ಚ್", "ಏಪ್ರಿಲ್", "ಮೇ", "ಜೂನ್", "ಜುಲೈ", "ಆಗಸ್ಟ್", "ಸೆಪ್ಟೆಂಬರ್", "ಅಕ್ಟೋಬರ್", "ನವೆಂಬರ್", "ಡಿಸೆಂಬರ್"],
  part: ["ಬೆಳಗ್ಗೆ", "ಮಧ್ಯಾಹ್ನ", "ಸಂಜೆ", "ರಾತ್ರಿ"],
  // The case ending goes on the clock, where it can be read aloud: "12:15ಕ್ಕೆ", "3 ಗಂಟೆಗೆ".
  clock: (h, mi, s) => `${KN.part![partOf(h)]} ${h12(h)}${mi ? ":" + mm(mi) + (s ? "ಕ್ಕೆ" : "") : s ? " ಗಂಟೆಗೆ" : " ಗಂಟೆ"}`,
  date: (d, m, y) => `${y ? y + "ರ " : ""}${KN.mo[m - 1]} ${d}`,
  join: (kind, day, time, s) => (time ? `${day}${kind === "date" ? "," : ""} ${time}` : kind === "date" && s ? day + "ಕ್ಕೆ" : day),
};

const HI: Words = {
  rel: ["कल", "आज", "कल"],
  wd: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  mo: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
  part: ["सुबह", "दोपहर", "शाम", "रात"],
  clock: (h, mi) => `${HI.part![partOf(h)]} ${h12(h)}${mi ? ":" + mm(mi) : ""} बजे`,
  join: (kind, day, time) => `${day}${time ? (kind === "date" ? ", " : " ") + time : ""}`,
};

const TA: Words = {
  rel: ["நேத்து", "இன்னைக்கு", "நாளைக்கு"],
  wd: ["ஞாயிற்றுக்கிழமை", "திங்கட்கிழமை", "செவ்வாய்க்கிழமை", "புதன்கிழமை", "வியாழக்கிழமை", "வெள்ளிக்கிழமை", "சனிக்கிழமை"],
  mo: ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
  part: ["காலை", "மதியம்", "சாயங்காலம்", "ராத்திரி"],
  monthFirst: true,
  clock: (h, mi) => `${TA.part![partOf(h)]} ${h12(h)}${mi ? ":" + mm(mi) : " மணி"}`,
  join: (kind, day, time) => `${day}${time ? (kind === "date" ? ", " : " ") + time : ""}`,
};

const TE: Words = {
  rel: ["నిన్న", "ఈరోజు", "రేపు"],
  wd: ["ఆదివారం", "సోమవారం", "మంగళవారం", "బుధవారం", "గురువారం", "శుక్రవారం", "శనివారం"],
  mo: ["జనవరి", "ఫిబ్రవరి", "మార్చి", "ఏప్రిల్", "మే", "జూన్", "జులై", "ఆగస్టు", "సెప్టెంబర్", "అక్టోబర్", "నవంబర్", "డిసెంబర్"],
  part: ["ఉదయం", "మధ్యాహ్నం", "సాయంత్రం", "రాత్రి"],
  monthFirst: true,
  clock: (h, mi) => `${TE.part![partOf(h)]} ${h12(h)}${mi ? ":" + mm(mi) : " గంటలు"}`,
  join: (kind, day, time) => `${day}${time ? (kind === "date" ? ", " : " ") + time : ""}`,
};

const WORDS: Record<string, Words> = {
  "en-IN": EN,
  "kn-IN": KN,
  "hi-IN": HI,
  "ta-IN": TA,
  "te-IN": TE,
  "ml-IN": {
    rel: ["ഇന്നലെ", "ഇന്ന്", "നാളെ"],
    wd: ["ഞായറാഴ്‌ച", "തിങ്കളാഴ്‌ച", "ചൊവ്വാഴ്‌ച", "ബുധനാഴ്‌ച", "വ്യാഴാഴ്‌ച", "വെള്ളിയാഴ്‌ച", "ശനിയാഴ്‌ച"],
    mo: ["ജനുവരി", "ഫെബ്രുവരി", "മാർച്ച്", "ഏപ്രിൽ", "മേയ്", "ജൂൺ", "ജൂലൈ", "ഓഗസ്റ്റ്", "സെപ്റ്റംബർ", "ഒക്‌ടോബർ", "നവംബർ", "ഡിസംബർ"],
    part: ["രാവിലെ", "ഉച്ചയ്ക്ക്", "വൈകുന്നേരം", "രാത്രി"],
    monthFirst: true,
  },
  "mr-IN": {
    rel: ["काल", "आज", "उद्या"],
    wd: ["रविवार", "सोमवार", "मंगळवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
    mo: ["जानेवारी", "फेब्रुवारी", "मार्च", "एप्रिल", "मे", "जून", "जुलै", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"],
    part: ["सकाळी", "दुपारी", "संध्याकाळी", "रात्री"],
  },
  "bn-IN": {
    rel: ["গতকাল", "আজ", "আগামীকাল"],
    wd: ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"],
    mo: ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"],
    part: ["সকাল", "দুপুর", "সন্ধ্যা", "রাত"],
  },
  "gu-IN": {
    rel: ["ગઈકાલે", "આજે", "આવતીકાલે"],
    wd: ["રવિવાર", "સોમવાર", "મંગળવાર", "બુધવાર", "ગુરુવાર", "શુક્રવાર", "શનિવાર"],
    mo: ["જાન્યુઆરી", "ફેબ્રુઆરી", "માર્ચ", "એપ્રિલ", "મે", "જૂન", "જુલાઈ", "ઑગસ્ટ", "સપ્ટેમ્બર", "ઑક્ટોબર", "નવેમ્બર", "ડિસેમ્બર"],
    part: ["સવારે", "બપોરે", "સાંજે", "રાત્રે"],
  },
  "pa-IN": {
    rel: ["ਬੀਤਿਆ ਕੱਲ੍ਹ", "ਅੱਜ", "ਭਲਕੇ"],
    wd: ["ਐਤਵਾਰ", "ਸੋਮਵਾਰ", "ਮੰਗਲਵਾਰ", "ਬੁੱਧਵਾਰ", "ਵੀਰਵਾਰ", "ਸ਼ੁੱਕਰਵਾਰ", "ਸ਼ਨੀਵਾਰ"],
    mo: ["ਜਨਵਰੀ", "ਫ਼ਰਵਰੀ", "ਮਾਰਚ", "ਅਪ੍ਰੈਲ", "ਮਈ", "ਜੂਨ", "ਜੁਲਾਈ", "ਅਗਸਤ", "ਸਤੰਬਰ", "ਅਕਤੂਬਰ", "ਨਵੰਬਰ", "ਦਸੰਬਰ"],
    part: ["ਸਵੇਰੇ", "ਦੁਪਹਿਰੇ", "ਸ਼ਾਮੀਂ", "ਰਾਤੀਂ"],
  },
  "od-IN": {
    rel: ["ଗତକାଲି", "ଆଜି", "ଆସନ୍ତାକାଲି"],
    wd: ["ରବିବାର", "ସୋମବାର", "ମଙ୍ଗଳବାର", "ବୁଧବାର", "ଗୁରୁବାର", "ଶୁକ୍ରବାର", "ଶନିବାର"],
    mo: ["ଜାନୁଆରୀ", "ଫେବୃଆରୀ", "ମାର୍ଚ୍ଚ", "ଅପ୍ରେଲ", "ମଇ", "ଜୁନ", "ଜୁଲାଇ", "ଅଗଷ୍ଟ", "ସେପ୍ଟେମ୍ବର", "ଅକ୍ଟୋବର", "ନଭେମ୍ବର", "ଡିସେମ୍ବର"],
    monthFirst: true,
  },
  "as-IN": {
    rel: ["কালি", "আজি", "কাইলৈ"],
    wd: ["দেওবাৰ", "সোমবাৰ", "মঙ্গলবাৰ", "বুধবাৰ", "বৃহস্পতিবাৰ", "শুক্ৰবাৰ", "শনিবাৰ"],
    mo: ["জানুৱাৰী", "ফেব্ৰুৱাৰী", "মাৰ্চ", "এপ্ৰিল", "মে’", "জুন", "জুলাই", "আগষ্ট", "ছেপ্তেম্বৰ", "অক্টোবৰ", "নৱেম্বৰ", "ডিচেম্বৰ"],
  },
  "ur-IN": {
    rel: ["کل", "آج", "آئندہ کل"],
    wd: ["اتوار", "پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ"],
    mo: ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"],
    part: ["صبح", "دوپہر", "شام", "رات"],
  },
  "ne-IN": {
    rel: ["हिजो", "आज", "भोलि"],
    wd: ["आइतबार", "सोमबार", "मङ्गलबार", "बुधबार", "बिहिबार", "शुक्रबार", "शनिबार"],
    mo: ["जनवरी", "फेब्रुअरी", "मार्च", "अप्रिल", "मे", "जुन", "जुलाई", "अगस्ट", "सेप्टेम्बर", "अक्टोबर", "नोभेम्बर", "डिसेम्बर"],
    monthFirst: true,
  },
  "kok-IN": {
    rel: ["काल", "आयज", "फाल्यां"],
    wd: ["आयतार", "सोमार", "मंगळार", "बुधवार", "बिरेस्तार", "शुक्रार", "शेनवार"],
    mo: ["जानेवारी", "फेब्रुवारी", "मार्च", "एप्रील", "मे", "जून", "जुलय", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"],
  },
};

/** Languages whose dates are said in their own words. Everything else reads them in English. */
export const DATE_LANGUAGES = Object.keys(WORDS);

const dayNo = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m - 1, d) / 864e5);

export interface WhenOptions {
  /** Whose wall clock: the user's for reminders, the other person's for the day something happens. */
  tz: string;
  /** "kn-IN", "hi-IN", … Anything without a table reads as English. */
  lang: string;
  /** UTC ms. "Tomorrow" and whether to show the year are decided against this, in `tz`. */
  now: number;
  /** A sentence form carries its own preposition or case ending ("on Monday at 3 pm"); a label does not ("Monday, 3 pm"). */
  form?: Form;
  only?: "time";
}

/**
 * @param when UTC ms for a day with a time, or "YYYY-MM-DD" for a day alone (already a calendar date in `tz`).
 */
export function fmtWhen(when: number | string, o: WhenOptions): string {
  const t = WORDS[o.lang] ?? EN;
  const s = (o.form ?? "label") === "sentence";
  const n = localParts(o.now, o.tz);
  let p: { y: number; m: number; d: number };
  let time = "";
  // The day as people say it. With "night" in front, one o'clock belongs to the evening before:
  // 1:10 the coming night is "tonight, night 1:10", not "tomorrow night".
  // Only while it is not yet past midnight: after that the calendar day is the plain one.
  let said: { y: number; m: number; d: number } | null = null;
  if (typeof when === "number") {
    const l = localParts(when, o.tz);
    p = l;
    time = clock(t, l.h, l.mi, s);
    if (o.only === "time") return time;
    if (t.part && l.h < 4 && n.h >= 4) {
      const before = new Date(Date.UTC(l.y, l.m - 1, l.d - 1));
      said = { y: before.getUTCFullYear(), m: before.getUTCMonth() + 1, d: before.getUTCDate() };
    }
  } else {
    const d = parseYmd(when);
    if (!d) return "";
    p = d;
  }
  const diff = dayNo(p.y, p.m, p.d) - dayNo(n.y, n.m, n.d);
  const join = t.join ?? ((kind: Kind, day: string, tm: string) => `${day}${tm ? (kind === "date" || !t.part ? ", " : " ") + tm : ""}`);
  const w = said ?? p;
  const near = said ? dayNo(w.y, w.m, w.d) - dayNo(n.y, n.m, n.d) : diff;
  if (near >= -1 && near <= 1) return join("rel", t.rel[near + 1], time, s);
  if (near >= 2 && near <= 6) return join("wd", t.wd[new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay()], time, s);
  // A year only where leaving it out could mislead: a date in another year and more than half a year away.
  const year = p.y !== n.y && Math.abs(diff) > 180 ? p.y : 0;
  const date = t.date ? t.date(p.d, p.m, year, s) : `${t.monthFirst ? `${t.mo[p.m - 1]} ${p.d}` : `${p.d} ${t.mo[p.m - 1]}`}${year ? " " + year : ""}`;
  return join("date", date, time, s);
}

function clock(t: Words, h: number, mi: number, sentence: boolean): string {
  if (t.clock) return t.clock(h, mi, sentence);
  if (t.part) return `${t.part[partOf(h)]} ${h12(h)}:${mm(mi)}`;
  return `${h12(h)}:${mm(mi)} ${h < 12 ? "am" : "pm"}`;
}
