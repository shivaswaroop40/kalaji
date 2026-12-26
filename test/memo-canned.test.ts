import { describe, expect, it } from "vitest";
import { readMemo } from "../src/sarvam";

// What readMemo does with a model answer, with the model itself stood in for. Invented people throughout.
// 25 December 2026 is a Friday: Monday is the 28th, Thursday the 31st.
const env = { SARVAM_API_KEY: "x", CHAT: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("1") }) } } as never;
const F = (o: Record<string, unknown>) => ({ relation: "family", title_own: "", ask_own: "", event_date: "", date_phrase: "", ask: [], tell: [], evidence: "", event_time: "", call_time: "", call_zone: "mine", repeat: "none", ...o });

async function read(transcript: string, canned: unknown, known: string[] = []) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: "save_followups", arguments: JSON.stringify(canned) } }] } }] }), { status: 200 })) as typeof fetch;
  try {
    const r = await readMemo(env, transcript, Date.UTC(2026, 11, 25, 10, 0, 0), "Asia/Kolkata", known);
    return { followups: r.followups.map((f) => `${f.person} | ${f.title} | ${f.event_date} | ${f.ask.join("/")}`), news: r.news.map((n) => `${n.person}: ${n.text}`) };
  } finally {
    globalThis.fetch = real;
  }
}

describe("reading a memo, given the model's answer", () => {
  it("takes a matter off the wrong person when its owner has it too, however it is worded", async () => {
    const memo = "ಅಜ್ಜಿ ಹುಷಾರಾಗಿದ್ದಾರೆ. ದೊಡ್ಡಮ್ಮ ಹೇಳ್ತಿದ್ರು ಸ್ವಲ್ಪ ಕಾಲು ನೋವಿದೆ, ಅದಕ್ಕೆ oil ಹಚ್ಕೋಬೇಕು.";
    const out = await read(memo, {
      followups: [F({ person: "Ajji", person_own: "ಅಜ್ಜಿ", title: "leg pain", title_own: "ಕಾಲು ನೋವಿದೆ", ask: ["How are you feeling?"] }), F({ person: "Doddamma", person_own: "ದೊಡ್ಡಮ್ಮ", title: "leg pain and oil", title_own: "ಕಾಲು ನೋವು", ask: ["How are you feeling?"] })],
      news: [],
    });
    expect(out.followups).toEqual(["Doddamma | leg pain |  | How are you feeling now?"]);
  });

  it("takes it off too when the owner has another entry and this person is simply fine", async () => {
    const memo = "ಅಜ್ಜಿ ಹುಷಾರಾಗಿದ್ದಾರೆ. ದೊಡ್ಡಮ್ಮ ಹೇಳ್ತಿದ್ರು ಸ್ವಲ್ಪ ಕಾಲು ನೋವಿದೆ ಅಂತ. Monday doctor ಹತ್ರ ಹೋಗ್ತಾರೆ.";
    const out = await read(memo, {
      followups: [F({ person: "Ajji", person_own: "ಅಜ್ಜಿ", title: "leg pain", title_own: "ಕಾಲು ನೋವಿದೆ", ask: ["How are you feeling?"] }), F({ person: "Doddamma", person_own: "ದೊಡ್ಡಮ್ಮ", title: "doctor visit", title_own: "doctor ಹತ್ರ", event_date: "2026-12-28", date_phrase: "Monday", ask: ["What did the doctor say?"] })],
      news: [{ person: "Ajji", person_own: "ಅಜ್ಜಿ", text: "ಹುಷಾರಾಗಿದ್ದಾರೆ" }],
    });
    expect(out.followups).toEqual(["Doddamma | doctor visit | 2026-12-28 | What did the doctor say?"]);
    expect(out.news).toEqual(["Ajji: ಹುಷಾರಾಗಿದ್ದಾರೆ"]);
  });

  it("takes a day off the person it was not said about", async () => {
    const memo = "ಅತ್ತೆಗೆ ಹಲ್ಲು ನೋವಿದೆ. ದೊಡ್ಡಮ್ಮನಿಗೆ Monday eye operation ಇದೆ.";
    const atte = F({ person: "Atte", person_own: "ಅತ್ತೆಗೆ", title: "doctor appointment", title_own: "ಹಲ್ಲು ನೋವಿದೆ", event_date: "2026-12-28", date_phrase: "Monday", ask: ["What did the doctor say?"] });
    const moved = await read(memo, { followups: [atte, F({ person: "Doddamma", person_own: "ದೊಡ್ಡಮ್ಮನಿಗೆ", title: "eye operation", title_own: "eye operation", ask: ["How did the operation go?"] })], news: [] });
    expect(moved.followups[0]).toBe("Atte | doctor appointment |  | What did the doctor say?");
    const copied = await read(memo, { followups: [atte, F({ person: "Doddamma", person_own: "ದೊಡ್ಡಮ್ಮನಿಗೆ", title: "eye operation", title_own: "eye operation", event_date: "2026-12-28", date_phrase: "Monday", ask: ["How did the operation go?"] })], news: [] });
    expect(copied.followups).toEqual(["Atte | doctor appointment |  | What did the doctor say?", "Doddamma | eye operation | 2026-12-28 | How are you feeling now?"]);
  });

  it("keeps each person's own check-up in a forwarded message", async () => {
    const memo = "[This message was sent to the speaker by Amma. The words below are Amma's own.]\nAppa's check-up is on Monday, mine is on Thursday.";
    const out = await read(memo, {
      followups: [F({ person: "Appa", person_own: "Appa", title: "check-up", title_own: "check-up", event_date: "2026-12-28", date_phrase: "Monday", ask: ["What did the doctor say?"] }), F({ person: "Amma", person_own: "Amma", title: "check-up", title_own: "check-up", event_date: "2026-12-31", date_phrase: "Thursday", ask: ["What did the doctor say?"] })],
      news: [],
    });
    expect(out.followups).toEqual(["Appa | check-up | 2026-12-28 | What did the doctor say?", "Amma | check-up | 2026-12-31 | What did the doctor say?"]);
  });

  it("does not take 'cannot see well' or 'not well, they say' for being fine", async () => {
    const dated = await read("ಅಜ್ಜಿಗೆ ಕಣ್ಣು ಚೆನ್ನಾಗಿ ಕಾಣ್ತಿಲ್ಲ, ಸೋಮವಾರ doctor ಹತ್ರ ಹೋಗ್ತಾರೆ", { followups: [F({ person: "Ajji", person_own: "ಅಜ್ಜಿಗೆ", title: "eye check", title_own: "ಕಣ್ಣು ಚೆನ್ನಾಗಿ ಕಾಣ್ತಿಲ್ಲ", event_date: "2026-12-28", date_phrase: "ಸೋಮವಾರ", ask: ["What did the doctor say?"] })], news: [] });
    expect(dated.followups).toEqual(["Ajji | eye check | 2026-12-28 | What did the doctor say?"]);
    const said = await read("ಅಜ್ಜಿಗೆ ಮೈ ಚೆನ್ನಾಗಿಲ್ವಂತೆ. Doctor ಹತ್ರ ಹೋಗ್ಬೇಕಂತೆ.", { followups: [F({ person: "Ajji", person_own: "ಅಜ್ಜಿಗೆ", title: "health check", title_own: "ಮೈ ಚೆನ್ನಾಗಿಲ್ವಂತೆ", ask: ["What did the doctor say?"] })], news: [] });
    expect(said.followups.length).toBe(1);
  });

  it("files 'she is fine' as news even when the model stamps it with today", async () => {
    const out = await read("ಇವತ್ತು ಬೆಳಗ್ಗೆ ಅತ್ತೆಗೆ call ಮಾಡಿದ್ದೆ. ಅವರು ಚೆನ್ನಾಗಿದ್ದಾರೆ.", { followups: [F({ person: "Atte", person_own: "ಅತ್ತೆಗೆ", title: "doing well", title_own: "ಚೆನ್ನಾಗಿದ್ದಾರೆ", event_date: "2026-12-25", date_phrase: "ಇವತ್ತು" })], news: [] });
    expect(out.followups).toEqual([]);
    expect(out.news).toEqual(["Atte: ಚೆನ್ನಾಗಿದ್ದಾರೆ"]);
  });

  it("names the reminder after what happens on its day", async () => {
    const out = await read("Amma's operation was yesterday and it went well. Her follow-up check is on Monday.", {
      followups: [F({ person: "Amma", person_own: "Amma", title: "operation", title_own: "operation", ask: ["How is the recovery going?"] }), F({ person: "Amma", person_own: "Amma", title: "follow-up check", title_own: "follow-up check", event_date: "2026-12-28", date_phrase: "Monday", ask: ["What did the doctor say?"] })],
      news: [],
    });
    expect(out.followups).toEqual(["Amma | follow-up check | 2026-12-28 | How are you feeling now?"]);
  });

  it("keeps a known person's name when the sentence puts an ending on it", async () => {
    const out = await read("ಅಮ್ಮನಿಂದ call ಬಂತು, ನಾಳೆ eye checkup ಇದೆ ಅಂತ", { followups: [F({ person: "Amma", person_own: "ಅಮ್ಮನಿಂದ", title: "eye checkup", title_own: "eye checkup", event_date: "2026-12-26", date_phrase: "ನಾಳೆ", ask: ["What did the doctor say?"] })], news: [] }, ["Amma"]);
    expect(out.followups).toEqual(["Amma | eye checkup | 2026-12-26 | What did the doctor say?"]);
  });
});

describe("a later memo about something already saved", () => {
  const saved = [
    { id: 1, person: "Amma", title: "doctor appointment", date: "2026-12-28" },
    { id: 3, person: "Amma", title: "eye checkup", date: "2026-12-30" },
    { id: 2, person: "Akka", title: "job interview", date: "2026-12-30" },
  ];
  async function later(transcript: string, canned: unknown) {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: "save_followups", arguments: JSON.stringify(canned) } }] } }] }), { status: 200 })) as typeof fetch;
    try {
      const r = await readMemo(env, transcript, Date.UTC(2026, 11, 25, 10, 0, 0), "Asia/Kolkata", ["Amma", "Akka"], saved);
      return { replaces: r.followups.map((f) => f.replaces), cancelled: r.cancelled, kept: r.followups.length };
    } finally {
      globalThis.fetch = real;
    }
  }
  const moved = "Amma's doctor's appointment got rescheduled to Tuesday";
  const entry = (o: Record<string, unknown>) => F({ person: "Amma", person_own: "Amma", title: "doctor appointment", event_date: "2026-12-29", date_phrase: "Tuesday", ask: ["What did the doctor say?"], ...o });

  it("replaces the entry of the same name, even when the model points at another of that person's", async () => {
    expect((await later(moved, { followups: [entry({ replaces: 3 })], news: [], cancelled: [] })).replaces).toEqual([1]);
  });
  it("replaces it when the model points at nothing but the memo says it moved", async () => {
    expect((await later(moved, { followups: [entry({ replaces: 0 })], news: [], cancelled: [] })).replaces).toEqual([1]);
  });
  it("never replaces another person's entry", async () => {
    expect((await later("Appa's interview got moved to Tuesday", { followups: [entry({ person: "Appa", person_own: "Appa", title: "job interview", replaces: 2 })], news: [], cancelled: [] })).replaces).toEqual([0]);
  });
  it("a new matter for the same person replaces nothing, whatever the model says", async () => {
    const out = await later("Amma has a dentist appointment on Tuesday", { followups: [entry({ title: "dentist appointment", replaces: 1 })], news: [], cancelled: [] });
    expect(out.replaces).toEqual([0]);
  });
  it("cancelled wins when the model says both, and the cancelled matter is not saved again", async () => {
    const out = await later("Akka's interview got cancelled", { followups: [F({ person: "Akka", person_own: "Akka", title: "interview", event_date: "2026-12-29", ask: ["How did it go?"], replaces: 2 })], news: [], cancelled: [2] });
    expect(out).toEqual({ replaces: [], cancelled: [2], kept: 0 });
  });
  it("a cancellation with someone else's number goes to the person the memo names", async () => {
    // What the model once answered: Akka's interview is cancelled, with the number of Amma's appointment.
    const wrong = { followups: [], news: [{ person: "Akka", person_own: "Akka", text: "interview got cancelled" }], cancelled: [1] };
    expect((await later("Akka's interview got cancelled", wrong)).cancelled).toEqual([2]);
    // Amma has two things saved and the memo's words fit neither better: nothing is taken off.
    expect((await later("Amma's thing got cancelled", { followups: [], news: [], cancelled: [2] })).cancelled).toEqual([]);
    // With nobody named, the model's number stands.
    expect((await later("The interview got cancelled", { followups: [], news: [], cancelled: [2] })).cancelled).toEqual([2]);
  });
  it("a number the model made up cancels nothing", async () => {
    expect((await later("Akka's interview got cancelled", { followups: [], news: [], cancelled: [9] })).cancelled).toEqual([]);
  });
});
