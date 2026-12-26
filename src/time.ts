// Time-zone arithmetic and check-in planning. Instants are UTC milliseconds;
// event dates are calendar dates ("YYYY-MM-DD") in the other person's zone.

export interface LocalParts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  weekday: number; // 0 = Sunday
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

export function localParts(utcMs: number, tz: string): LocalParts {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { y: p.year, m: p.month, d: p.day, h: p.hour, mi: p.minute, weekday };
}

function offsetMs(utcMs: number, tz: string): number {
  const p = localParts(utcMs, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  return asUtc - Math.floor(utcMs / 60000) * 60000;
}

/** The UTC instant of a wall-clock time in a zone. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

export function ymd(p: { y: number; m: number; d: number }): string {
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function parseYmd(s: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const out = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  const check = new Date(Date.UTC(out.y, out.m - 1, out.d));
  return check.getUTCMonth() === out.m - 1 && check.getUTCDate() === out.d ? out : null;
}

export function addDays(date: string, n: number): string {
  const p = parseYmd(date)!;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return ymd({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function weekdayOf(date: string): number {
  const p = parseYmd(date)!;
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

export function fmtDate(date: string): string {
  const p = parseYmd(date)!;
  return `${DAYS[weekdayOf(date)]} ${p.d} ${MONTHS[p.m - 1]}`;
}

export function fmtTime(utcMs: number, tz: string): string {
  const p = localParts(utcMs, tz);
  return `${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`;
}

export function fmtDateTime(utcMs: number, tz: string): string {
  const p = localParts(utcMs, tz);
  return `${DAYS[p.weekday]} ${p.d} ${MONTHS[p.m - 1]}, ${fmtTime(utcMs, tz)}`;
}

/** A 14-day calendar in the other person's zone, for the extraction prompt. */
export function calendarLines(nowMs: number, tz: string): string {
  const today = ymd(localParts(nowMs, tz));
  return Array.from({ length: 14 }, (_, i) => {
    const date = addDays(today, i);
    return `${date} ${DAYS[weekdayOf(date)]}${i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""}`;
  }).join("\n");
}

const WEEKDAY_WORDS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  ಭಾನುವಾರ: 0, ಸೋಮವಾರ: 1, ಮಂಗಳವಾರ: 2, ಬುಧವಾರ: 3, ಗುರುವಾರ: 4, ಶುಕ್ರವಾರ: 5, ಶನಿವಾರ: 6,
  रविवार: 0, सोमवार: 1, मंगलवार: 2, बुधवार: 3, गुरुवार: 4, शुक्रवार: 5, शनिवार: 6,
};

/**
 * The date a follow-up should carry, corrected in code where the model slips:
 * a day already past becomes no date at all, and "Friday" lands on the coming Friday.
 */
export function settleDate(date: string, phrase: string, nowMs: number, tz: string): string {
  const today = ymd(localParts(nowMs, tz));
  if (!parseYmd(date) || date < today) return "";
  const lower = phrase.toLowerCase();
  if (/\b(last|previous|ago)\b|ಕಳೆದ|ಹೋದ|पिछले/.test(lower)) return "";
  for (const [word, day] of Object.entries(WEEKDAY_WORDS)) {
    if (!lower.includes(word)) continue;
    const coming = addDays(today, (day - weekdayOf(today) + 7) % 7);
    // "Next Monday" may honestly mean the one after; a bare "Monday" never does.
    const saysNext = /\bnext\b|ಮುಂದಿನ|अगले/.test(lower);
    if (weekdayOf(date) !== day || (!saysNext && date > coming)) return coming;
  }
  return date;
}

const MONTH_STEMS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * A date the memo writes out in full ("14 February 2027", "08 Jan", "08/01/2027") is used as written:
 * the weekday beside it is not a reason to move it to the coming week. Returns the date, "" when it
 * is written out but already past or more than a year away, and null when the memo does not write it out.
 */
export function writtenDate(date: string, text: string, nowMs: number, tz: string): string | null {
  const p = parseYmd(date);
  if (!p) return null;
  const t = text.toLowerCase();
  const mon = MONTH_STEMS[p.m - 1];
  const nth = `0?${p.d}(?:st|nd|rd|th)?`;
  const words = new RegExp(`(?<!\\d)${nth},?\\s+(?:of\\s+)?${mon}[a-z]*|\\b${mon}[a-z]*\\.?,?\\s+${nth}(?!\\d)`);
  const figures = new RegExp(`(?<!\\d)0?${p.d}[/.-]0?${p.m}[/.-](?:${p.y}|${String(p.y).slice(2)})(?!\\d)|(?<!\\d)${p.y}-0?${p.m}-0?${p.d}(?!\\d)`);
  if (!words.test(t) && !figures.test(t)) return null;
  const today = ymd(localParts(nowMs, tz));
  return date >= today && date <= addDays(today, 370) ? date : "";
}

/**
 * Every date the text writes out in full that is still ahead, within about a year: "14 February 2027",
 * "Feb 14", "08/01/2027" (day first, as it is written in India). A date with no year is the next one to come.
 */
export function datesWritten(text: string, nowMs: number, tz: string): string[] {
  const today = ymd(localParts(nowMs, tz));
  const thisYear = Number(today.slice(0, 4));
  const found = new Set<string>();
  const add = (y: number, m: number, d: number) => {
    for (const year of y ? [y] : [thisYear, thisYear + 1]) {
      const date = `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (parseYmd(date) && date >= today && date <= addDays(today, 370)) return void found.add(date);
    }
  };
  const t = text.toLowerCase();
  const month = `(${MONTH_STEMS.join("|")})[a-z]*`;
  const full = (y: string | undefined) => (y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : 0);
  for (const m of t.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(?:of\\s+)?${month}\\.?,?(?:\\s+(\\d{4}))?`, "g"))) add(full(m[3]), MONTH_STEMS.indexOf(m[2]) + 1, Number(m[1]));
  for (const m of t.matchAll(new RegExp(`\\b${month}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(\\d{4}))?`, "g"))) add(full(m[3]), MONTH_STEMS.indexOf(m[1]) + 1, Number(m[2]));
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/g)) add(full(m[3]), Number(m[2]), Number(m[1]));
  return [...found].sort();
}

/** True when the phrase names a weekday and the date falls on a different one. */
export function weekdayContradicts(phrase: string, date: string): boolean {
  const lower = phrase.toLowerCase();
  for (const [word, day] of Object.entries(WEEKDAY_WORDS)) {
    if (lower.includes(word)) return weekdayOf(date) !== day;
  }
  return false;
}

// ---- Check-in planning ----------------------------------------------------

export interface Zones {
  home: string; // the user's zone
  theirs: string; // the other person's zone
}

const THEIR_DAY_START = 8 * 60;
const THEIR_DAY_END = 21 * 60 + 30;

function inTheirDay(utcMs: number, tz: string): boolean {
  const p = localParts(utcMs, tz);
  const minutes = p.h * 60 + p.mi;
  return minutes >= THEIR_DAY_START && minutes <= THEIR_DAY_END;
}

/**
 * The moment to nudge on a given date (a date in the user's own zone): lunch on
 * weekdays, mid-morning at weekends, moved if that is night for the other person.
 */
export function slotFor(homeDate: string, zones: Zones): number {
  const p = parseYmd(homeDate)!;
  const weekend = [0, 6].includes(weekdayOf(homeDate));
  const candidates: Array<[number, number]> = weekend
    ? [[10, 30], [9, 0], [13, 0], [18, 0], [20, 0], [8, 0]]
    : [[12, 15], [17, 15], [8, 0], [19, 30], [20, 30]];
  for (const [h, mi] of candidates) {
    const t = zonedToUtc(p.y, p.m, p.d, h, mi, zones.home);
    if (inTheirDay(t, zones.theirs)) return t;
  }
  return zonedToUtc(p.y, p.m, p.d, candidates[0][0], candidates[0][1], zones.home);
}

const HOME_DAY_START = 7 * 60 + 30;
const HOME_DAY_END = 22 * 60 + 30;

/** A moment when the user is up and it is daytime for the other person. */
function bothAwake(utcMs: number, zones: Zones): boolean {
  const p = localParts(utcMs, zones.home);
  const minutes = p.h * 60 + p.mi;
  return minutes >= HOME_DAY_START && minutes <= HOME_DAY_END && inTheirDay(utcMs, zones.theirs);
}

const AFTER_EVENT = 90 * 60_000;

export interface PlannedCheckin {
  dueAt: number;
  label: "the day itself" | "the day after" | "a week later" | "next call";
}

export interface PlanInput {
  now: number;
  eventDate: string | null; // date in their zone
  relation: "family" | "friend" | "other";
  once: boolean;
  callPlanAt: number | null; // when the user said they would call, if they did
  zones: Zones;
  /** The moment the matter itself happens, when the memo gave a time of day. */
  eventAt?: number | null;
  /** The moment the speaker asked to be reminded at ("in ten minutes"). It comes first, whatever the day. */
  remindAt?: number | null;
}

/** A moment the speaker named is kept even when it is seconds away. */
const A_MOMENT = 10_000;

/**
 * "At 3:37", said at 15:36, means 15:37 today: how many seconds until a clock time next comes round.
 * A bare hour up to eleven is tried in the afternoon too, unless they said morning.
 */
export function secondsUntil(h: number, mi: number, now: number, tz: string, morning = false): number {
  const p = localParts(now, tz);
  const today = ymd(p);
  const hours = h >= 1 && h <= 11 && !morning ? [h, h + 12] : [h];
  const moments = [today, addDays(today, 1)].flatMap((day) => {
    const d = parseYmd(day)!;
    return hours.map((hh) => zonedToUtc(d.y, d.m, d.d, hh, mi, tz));
  });
  // The minute now showing on the clock still counts as now.
  const next = Math.min(...moments.filter((t) => t > now - 60_000));
  return Math.max(Math.round(A_MOMENT / 1000), Math.round((next - now) / 1000));
}

/** Turn one event into the moments worth a check-in. Pure, so it is easy to test. */
export function planCheckins(input: PlanInput): PlannedCheckin[] {
  const plan = planByDay(input);
  if (!input.remindAt) return plan;
  // What they asked for comes first. A check-in the plan had for the same hour, or for "the next call",
  // would say the same thing twice, so the asked one stands in for it.
  const at = Math.max(input.remindAt, input.now + A_MOMENT);
  const stoodIn = plan.find((c) => c.label === "next call" || c.dueAt < at + 3600_000);
  return [{ dueAt: at, label: stoodIn?.label ?? "next call" }, ...plan.filter((c) => c !== stoodIn && c.dueAt >= at + 3600_000)];
}

function planByDay(input: PlanInput): PlannedCheckin[] {
  const { now, eventDate, relation, once, callPlanAt, zones } = input;
  const eventAt = input.eventAt ?? null;
  let missedTheDay = false;
  const soonest = now + 2 * 60_000;
  const homeToday = ymd(localParts(now, zones.home));

  const nextFreeSlot = (fromHomeDate: string): number => {
    let date = fromHomeDate;
    for (let i = 0; i < 8; i++) {
      const t = slotFor(date, zones);
      if (t > soonest) return t;
      date = addDays(date, 1);
    }
    return slotFor(date, zones);
  };

  if (!eventDate) {
    // A time they named themselves is kept even if it is a minute away.
    const at = callPlanAt && callPlanAt > now ? Math.max(callPlanAt, now + A_MOMENT) : nextFreeSlot(addDays(homeToday, 1));
    return [{ dueAt: at, label: "next call" }];
  }

  const offsets: Array<[number, PlannedCheckin["label"]]> = once
    ? [[0, "the day itself"]]
    : relation === "family"
      ? [[0, "the day itself"], [1, "the day after"], [7, "a week later"]]
      : [[0, "the day itself"], [7, "a week later"]];

  const plan: PlannedCheckin[] = [];
  for (const [offset, label] of offsets) {
    const date = addDays(eventDate, offset);
    let at = slotFor(date, zones);
    if (offset === 0 && callPlanAt && Math.abs(callPlanAt - at) < 18 * 3600_000) at = callPlanAt;
    // A time they named themselves, a minute away or just gone, is kept: "remind me at 3:37" said at 3:36.
    if (at === callPlanAt && at > now - 5 * 60_000 && at <= soonest) at = now + A_MOMENT;
    else if (at <= soonest) {
      // The slot for that day has passed. Keep it only if there is still daytime left for them today.
      if (date < homeToday) continue;
      at = now + 30 * 60_000;
      if (!inTheirDay(at, zones.theirs) && !(offset === 0 && eventAt)) continue;
    }
    if (offset === 0 && eventAt && at < eventAt + AFTER_EVENT) {
      // "How did it go?" is no use before it has happened: wait until it is over,
      // and if both of you are not up by then, leave it to the next day.
      at = eventAt + AFTER_EVENT;
      if (!bothAwake(at, zones)) {
        missedTheDay = true;
        continue;
      }
    }
    plan.push({ dueAt: at, label });
  }
  if (missedTheDay && eventDate && !plan.some((c) => c.label === "the day after")) {
    const at = nextFreeSlot(addDays(eventDate, 1));
    plan.push({ dueAt: at, label: "the day after" });
    plan.sort((a, b) => a.dueAt - b.dueAt);
  }
  if (plan.length === 0) plan.push({ dueAt: nextFreeSlot(addDays(homeToday, 1)), label: "next call" });
  return plan;
}

/** "Next month", "in two weeks": a stretch of time, not a day anyone could be reminded on. */
export function vagueDay(phrase: string): boolean {
  return /month|\bweeks?\b|ತಿಂಗಳ|ಮುಂದಿನ ವಾರ|(ಒಂದು|ಎರಡು|ಮೂರು) ವಾರ|महीन|हफ़?्त|सप्ताह/i.test(phrase);
}
