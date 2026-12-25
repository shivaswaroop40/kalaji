/** Calendar entries for saved follow-ups: an .ics file (Apple Calendar, and any Android calendar app) and a Google Calendar link. */

export interface CalEvent {
  uid: string;
  title: string;
  details: string;
  /** All-day entry: the date as YYYY-MM-DD. */
  date?: string;
  /** Timed entry: the start as a UTC instant in milliseconds. Wins over `date`. */
  startAt?: number;
  minutes?: number;
  repeat?: "yearly" | "monthly" | "weekly" | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function dayAfter(date: string): string {
  const d = new Date(Date.parse(date + "T00:00:00Z") + 86_400_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** Start and end in the form both the file and the Google link use. */
function span(e: CalEvent): { start: string; end: string; allDay: boolean } {
  if (e.startAt) return { start: stamp(e.startAt), end: stamp(e.startAt + (e.minutes ?? 30) * 60_000), allDay: false };
  const date = e.date ?? "";
  return { start: date.replace(/-/g, ""), end: dayAfter(date), allDay: true };
}

const rule = (e: CalEvent) => (e.repeat ? `RRULE:FREQ=${e.repeat.toUpperCase()}` : "");

function text(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** A line may be at most 75 bytes. Indian scripts take three bytes a character, so the cut is counted in bytes. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 73 : 74)) {
      out.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function icsFile(events: CalEvent[], nowMs: number): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Kalaji//kalaji.dev//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    const s = span(e);
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp(nowMs)}`);
    lines.push(s.allDay ? `DTSTART;VALUE=DATE:${s.start}` : `DTSTART:${s.start}`, s.allDay ? `DTEND;VALUE=DATE:${s.end}` : `DTEND:${s.end}`);
    if (rule(e)) lines.push(rule(e));
    lines.push(`SUMMARY:${text(e.title)}`);
    if (e.details) lines.push(`DESCRIPTION:${text(e.details)}`);
    // An all-day entry would otherwise mark the whole day as busy.
    if (s.allDay) lines.push("TRANSP:TRANSPARENT");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function googleLink(e: CalEvent): string {
  const s = span(e);
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates: `${s.start}/${s.end}` });
  if (e.details) q.set("details", e.details);
  if (rule(e)) q.set("recur", rule(e));
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
