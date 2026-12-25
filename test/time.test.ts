import { describe, expect, it } from "vitest";
import { addDays, fmtDateTime, localParts, planCheckins, slotFor, weekdayContradicts, zonedToUtc, vagueDay } from "../src/time";

const zones = { home: "Europe/Stockholm", theirs: "Asia/Kolkata" };

describe("time zones", () => {
  it("converts wall-clock time in winter and summer", () => {
    expect(new Date(zonedToUtc(2026, 12, 31, 12, 15, "Europe/Stockholm")).toISOString()).toBe("2026-12-31T11:15:00.000Z");
    expect(new Date(zonedToUtc(2026, 7, 1, 12, 15, "Europe/Stockholm")).toISOString()).toBe("2026-07-01T10:15:00.000Z");
    expect(new Date(zonedToUtc(2026, 12, 31, 16, 45, "Asia/Kolkata")).toISOString()).toBe("2026-12-31T11:15:00.000Z");
  });
  it("adds days across a year end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("spots a weekday that does not match the date", () => {
    expect(weekdayContradicts("Thursday", "2026-12-31")).toBe(false);
    expect(weekdayContradicts("Friday", "2026-12-31")).toBe(true);
    expect(weekdayContradicts("ಗುರುವಾರ", "2026-12-30")).toBe(true);
    expect(weekdayContradicts("ನಾಳೆ", "2026-12-30")).toBe(false);
  });
});

describe("check-in planning", () => {
  const sat = zonedToUtc(2026, 12, 26, 12, 40, "Europe/Stockholm");

  it("nudges at lunch on weekdays, when it is afternoon in India", () => {
    const t = slotFor("2026-12-31", zones);
    expect(fmtDateTime(t, zones.home)).toBe("Thu 31 Dec, 12:15");
    expect(fmtDateTime(t, zones.theirs)).toBe("Thu 31 Dec, 16:45");
  });
  it("gives family three check-ins and friends two", () => {
    const base = { now: sat, eventDate: "2026-12-31", once: false, callPlanAt: null, zones };
    expect(planCheckins({ ...base, relation: "family" }).map((p) => p.label)).toEqual(["the day itself", "the day after", "a week later"]);
    expect(planCheckins({ ...base, relation: "friend" }).map((p) => p.label)).toEqual(["the day itself", "a week later"]);
    expect(planCheckins({ ...base, relation: "family", once: true })).toHaveLength(1);
  });
  it("never plans a check-in in the past or in their night", () => {
    for (const eventDate of ["2026-12-20", "2026-12-26", "2026-12-27", "2027-01-03"]) {
      for (const p of planCheckins({ now: sat, eventDate, relation: "family", once: false, callPlanAt: null, zones })) {
        expect(p.dueAt).toBeGreaterThan(sat);
        const their = localParts(p.dueAt, zones.theirs);
        expect(their.h).toBeGreaterThanOrEqual(8);
        expect(their.h).toBeLessThan(22);
      }
    }
  });
  it("falls back to one check-in when there is no date", () => {
    const plan = planCheckins({ now: sat, eventDate: null, relation: "friend", once: false, callPlanAt: null, zones });
    expect(plan).toHaveLength(1);
    expect(plan[0].label).toBe("next call");
  });
});

import { settleDate } from "../src/time";
describe("settleDate", () => {
  const now = Date.UTC(2026, 11, 24, 12, 0); // Thursday 24 Dec 2026
  it("drops a date already past", () => expect(settleDate("2026-12-22", "last Monday", now, "Asia/Kolkata")).toBe(""));
  it("drops 'last Monday' even when the model gives a coming date", () => expect(settleDate("2026-12-28", "last Monday", now, "Asia/Kolkata")).toBe(""));
  it("moves Friday off a Monday", () => expect(settleDate("2026-12-28", "Friday", now, "Asia/Kolkata")).toBe("2026-12-25"));
  it("pulls a weekday back from a week too far", () => expect(settleDate("2027-01-04", "Monday", now, "Asia/Kolkata")).toBe("2026-12-28"));
  it("leaves a right date alone", () => expect(settleDate("2026-12-25", "ನಾಳೆ", now, "Asia/Kolkata")).toBe("2026-12-25"));
});

describe("reminders wait until the event is over", () => {
  const now = Date.parse("2026-12-24T11:30:00+01:00"); // Thursday, 16:00 in India
  const plan = (eventDate: string, h: number, mi: number) =>
    planCheckins({ now, eventDate, relation: "family", once: false, callPlanAt: null, zones, eventAt: zonedToUtc(2026, 12, Number(eventDate.slice(8)), h, mi, zones.theirs) });

  it("asks after an evening appointment, not before it", () => {
    const first = plan("2026-12-24", 18, 0)[0];
    expect(first.label).toBe("the day itself");
    expect(fmtDateTime(first.dueAt, zones.home)).toBe("Thu 24 Dec, 15:00"); // 19:30 in India
  });

  it("keeps the usual lunchtime slot when the event was in their morning", () => {
    expect(fmtDateTime(plan("2026-12-25", 10, 0)[0].dueAt, zones.home)).toBe("Fri 25 Dec, 12:15");
  });

  it("leaves a late-night event to the next day", () => {
    const labels = plan("2026-12-25", 21, 0).map((p) => p.label);
    expect(labels[0]).toBe("the day after");
  });
});

describe("a stretch of time is not a day", () => {
  it("tells next month from Thursday", () => {
    expect(vagueDay("ಮುಂದಿನ ತಿಂಗಳು")).toBe(true);
    expect(vagueDay("ಎರಡು ವಾರ")).toBe(true);
    expect(vagueDay("in two weeks")).toBe(true);
    expect(vagueDay("ಗುರುವಾರ")).toBe(false);
    expect(vagueDay("Friday")).toBe(false);
  });
});
