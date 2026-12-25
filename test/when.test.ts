import { describe, expect, it } from "vitest";
import { DATE_LANGUAGES, fmtWhen } from "../src/when";

const tz = "Europe/Stockholm";
const now = Date.parse("2026-12-24T11:30:00+01:00"); // a Thursday
const at = (iso: string) => Date.parse(iso + "+01:00");
const say = (when: number | string, lang: string, form: "sentence" | "label" = "sentence") => fmtWhen(when, { tz, lang, now, form });

describe("a day and a time, in words", () => {
  it("says today, tomorrow and yesterday", () => {
    expect(say(at("2026-12-24T15:00:00"), "en-IN")).toBe("today at 3 pm");
    expect(say(at("2026-12-25T12:15:00"), "en-IN")).toBe("tomorrow at 12:15 pm");
    expect(say("2026-12-23", "en-IN", "label")).toBe("Yesterday");
  });

  it("uses the weekday within the week and the date after it", () => {
    expect(say(at("2026-12-28T12:15:00"), "en-IN")).toBe("on Monday at 12:15 pm");
    expect(say(at("2026-12-31T12:15:00"), "en-IN")).toBe("on 31 December at 12:15 pm");
    expect(say(at("2026-12-31T12:15:00"), "en-IN", "label")).toBe("31 Dec, 12:15 pm");
  });

  it("leaves the year out for next month, and shows it for a date far off", () => {
    expect(say(at("2027-01-14T12:15:00"), "en-IN")).toBe("on 14 January at 12:15 pm");
    expect(say("2027-08-20", "en-IN")).toBe("on 20 August 2027");
  });

  it("puts the Kannada case ending where it can be read aloud", () => {
    expect(say(at("2026-12-25T12:15:00"), "kn-IN")).toBe("ನಾಳೆ ಮಧ್ಯಾಹ್ನ 12:15ಕ್ಕೆ");
    expect(say(at("2026-12-24T15:00:00"), "kn-IN")).toBe("ಇವತ್ತು ಮಧ್ಯಾಹ್ನ 3 ಗಂಟೆಗೆ");
    expect(say(at("2026-12-28T08:00:00"), "kn-IN")).toBe("ಸೋಮವಾರ ಬೆಳಗ್ಗೆ 8 ಗಂಟೆಗೆ");
    expect(say(at("2026-12-31T18:30:00"), "kn-IN")).toBe("ಡಿಸೆಂಬರ್ 31, ಸಂಜೆ 6:30ಕ್ಕೆ");
    expect(say("2026-12-31", "kn-IN")).toBe("ಡಿಸೆಂಬರ್ 31ಕ್ಕೆ");
  });

  it("gives a label no ending", () => {
    expect(say(at("2026-12-25T12:15:00"), "kn-IN", "label")).toBe("ನಾಳೆ ಮಧ್ಯಾಹ್ನ 12:15");
    expect(say(at("2026-12-24T15:00:00"), "kn-IN", "label")).toBe("ಇವತ್ತು ಮಧ್ಯಾಹ್ನ 3 ಗಂಟೆ");
    expect(say("2026-12-25", "kn-IN", "label")).toBe("ನಾಳೆ");
  });

  it("speaks Hindi, Tamil and Telugu", () => {
    expect(say(at("2026-12-25T18:00:00"), "hi-IN", "label")).toBe("कल शाम 6 बजे");
    expect(say(at("2026-12-31T12:15:00"), "hi-IN", "label")).toBe("31 दिसंबर, दोपहर 12:15 बजे");
    expect(say(at("2026-12-25T12:15:00"), "ta-IN", "label")).toBe("நாளைக்கு மதியம் 12:15");
    expect(say(at("2026-12-28T12:15:00"), "te-IN", "label")).toBe("సోమవారం మధ్యాహ్నం 12:15");
  });

  it("uses a part of the day where the table has one, and am or pm where it does not", () => {
    expect(say(at("2026-12-25T12:15:00"), "bn-IN", "label")).toBe("আগামীকাল দুপুর 12:15");
    expect(say(at("2026-12-25T09:00:00"), "mr-IN", "label")).toBe("उद्या सकाळी 9:00");
    expect(say(at("2026-12-25T12:15:00"), "od-IN", "label")).toBe("ଆସନ୍ତାକାଲି, 12:15 pm");
    expect(say(at("2026-12-31T12:15:00"), "ml-IN", "label")).toBe("ഡിസംബർ 31, ഉച്ചയ്ക്ക് 12:15");
  });

  it("falls back to English for a language with no table", () => {
    expect(say(at("2026-12-25T12:15:00"), "sat-IN", "label")).toBe("Tomorrow, 12:15 pm");
  });

  it("decides the day on the clock it is asked about", () => {
    // 21:00 in Stockholm on the 24th is already the 25th in India.
    const late = at("2026-12-24T21:00:00");
    expect(fmtWhen(late, { tz, lang: "en-IN", now, form: "label" })).toBe("Today, 9 pm");
    expect(fmtWhen(late, { tz: "Asia/Kolkata", lang: "en-IN", now, form: "label" })).toBe("Tomorrow, 1:30 am");
    expect(fmtWhen(now, { tz: "Asia/Kolkata", lang: "en-IN", now, only: "time" })).toBe("4 pm");
  });

  it("calls the small hours part of the night before, where the language says night", () => {
    // Said at 14:30 on the 24th: 1:10 that coming night is tonight, though the calendar says the 25th.
    expect(say(at("2026-12-25T01:10:00"), "kn-IN")).toBe("ಇವತ್ತು ರಾತ್ರಿ 1:10ಕ್ಕೆ");
    expect(say(at("2026-12-26T01:10:00"), "kn-IN")).toBe("ನಾಳೆ ರಾತ್ರಿ 1:10ಕ್ಕೆ");
    expect(say(at("2026-12-25T01:10:00"), "hi-IN", "label")).toBe("आज रात 1:10 बजे");
    // English has am and pm, so the calendar day is the right one.
    expect(say(at("2026-12-25T01:10:00"), "en-IN")).toBe("tomorrow at 1:10 am");
    // Past midnight the calendar day is the plain one: 3:40 and 9:00 are both today, and 1:10 the night after is tomorrow.
    const midnight = at("2026-12-25T00:40:00");
    expect(fmtWhen(at("2026-12-25T03:40:00"), { tz, lang: "kn-IN", now: midnight, form: "sentence" })).toBe("ಇವತ್ತು ರಾತ್ರಿ 3:40ಕ್ಕೆ");
    expect(fmtWhen(at("2026-12-25T09:00:00"), { tz, lang: "kn-IN", now: midnight, form: "label" })).toBe("ಇವತ್ತು ಬೆಳಗ್ಗೆ 9 ಗಂಟೆ");
    expect(fmtWhen(at("2026-12-26T01:10:00"), { tz, lang: "kn-IN", now: midnight, form: "sentence" })).toBe("ನಾಳೆ ರಾತ್ರಿ 1:10ಕ್ಕೆ");
    // The night the clocks go back has an extra hour; the day word must not slip.
    const oct = Date.parse("2026-10-24T23:30:00+02:00");
    expect(fmtWhen(Date.parse("2026-10-25T03:30:00+01:00"), { tz, lang: "kn-IN", now: oct, form: "sentence" })).toBe("ಇವತ್ತು ರಾತ್ರಿ 3:30ಕ್ಕೆ");
    // A calendar date stays the calendar date.
    expect(say(at("2027-01-14T01:10:00"), "kn-IN", "label")).toContain("14");
  });

  it("never writes a digit that is not ASCII, in any language", () => {
    for (const lang of DATE_LANGUAGES) {
      for (const w of [at("2026-12-24T15:00:00"), at("2026-12-28T00:45:00"), at("2027-01-14T12:15:00"), "2027-08-20"]) {
        for (const form of ["sentence", "label"] as const) {
          const out = say(w, lang, form);
          expect(out, `${lang} ${w}`).not.toBe("");
          expect(out.replace(/[0-9]/g, ""), `${lang} ${out}`).not.toMatch(/\p{Nd}/u);
        }
      }
    }
  });
});
