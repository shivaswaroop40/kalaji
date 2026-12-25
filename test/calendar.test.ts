import { describe, expect, it } from "vitest";
import { googleLink, icsFile } from "../src/calendar";

const now = Date.UTC(2026, 11, 25, 9, 0, 0);

describe("calendar entries", () => {
  it("writes an all-day entry that ends the next day and does not block the day", () => {
    const ics = icsFile([{ uid: "1@kalaji.dev", title: "Ajji: eye checkup", details: "", date: "2026-12-31" }], now);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("TRANSP:TRANSPARENT");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("writes a timed entry in UTC with a half-hour length", () => {
    const ics = icsFile([{ uid: "2@kalaji.dev", title: "Meera: send the email", details: "", startAt: Date.UTC(2026, 11, 26, 7, 0, 0) }], now);
    expect(ics).toContain("DTSTART:20261226T070000Z");
    expect(ics).toContain("DTEND:20261226T073000Z");
  });

  it("repeats a birthday every year and escapes commas", () => {
    const ics = icsFile([{ uid: "3@kalaji.dev", title: "Amma: birthday, again", details: "Ask; say hello", date: "2027-01-12", repeat: "yearly" }], now);
    expect(ics).toContain("RRULE:FREQ=YEARLY");
    expect(ics).toContain("SUMMARY:Amma: birthday\\, again");
    expect(ics).toContain("DESCRIPTION:Ask\\; say hello");
  });

  it("keeps every line within 75 bytes without cutting a Kannada letter in half", () => {
    const title = "ಅಜ್ಜಿ: ಕಣ್ಣಿನ ಪರೀಕ್ಷೆ ಇದೆ, ಡಾಕ್ಟರ್ ಏನು ಹೇಳಿದ್ರು ಅಂತ ಕೇಳಬೇಕು ಮತ್ತೆ ಔಷಧಿ ಬಗ್ಗೆ ವಿಚಾರಿಸಬೇಕು";
    const ics = icsFile([{ uid: "4@kalaji.dev", title, details: "", date: "2026-12-31" }], now);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("SUMMARY:" + title.replace(/,/g, "\\,"));
  });

  it("puts several entries in one file", () => {
    const ics = icsFile([{ uid: "a", title: "A", details: "", date: "2026-12-26" }, { uid: "b", title: "B", details: "", date: "2026-12-27" }], now);
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(2);
  });

  it("builds a Google Calendar link with the same dates", () => {
    const allDay = new URL(googleLink({ uid: "1", title: "Ajji: eye checkup", details: "What did the doctor say?", date: "2026-12-31" }));
    expect(allDay.searchParams.get("dates")).toBe("20261231/20270101");
    expect(allDay.searchParams.get("text")).toBe("Ajji: eye checkup");
    const timed = new URL(googleLink({ uid: "2", title: "x", details: "", startAt: Date.UTC(2026, 11, 26, 7, 0, 0), repeat: "weekly" }));
    expect(timed.searchParams.get("dates")).toBe("20261226T070000Z/20261226T073000Z");
    expect(timed.searchParams.get("recur")).toBe("RRULE:FREQ=WEEKLY");
  });
});
