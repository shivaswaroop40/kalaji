import { describe, expect, it } from "vitest";
import { forDoctor, readBill, readMemo, readPaper } from "../src/sarvam";

// Payments and supplies, with the model's answer stood in for. Invented people throughout.
// 27 December 2026 is a Sunday.
const env = { SARVAM_API_KEY: "x", CHAT: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("1") }) } } as never;
const NOW = Date.UTC(2026, 11, 27, 10, 0, 0);
const F = (o: Record<string, unknown>) => ({ relation: "family", person_own: "", title_own: "", ask_own: "", event_date: "", date_phrase: "", ask: [], tell: [], evidence: "", event_time: "", call_time: "", call_date: "", call_part: "", call_zone: "mine", remind_in: 0, replaces: 0, repeat: "none", kind: "", left: 0, per_day: 0, ...o });

async function withAnswer<T>(tool: string, canned: unknown, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: tool, arguments: JSON.stringify(canned) } }] } }] }), { status: 200 })) as never;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}
const memo = (said: string, followups: unknown[], news: unknown[] = [], known: string[] = []) => withAnswer("save_followups", { followups, news }, () => readMemo(env, said, NOW, "Asia/Kolkata", known));

describe("tablets and other things that run out", () => {
  it("counts the day they run out from how many are left and how many are taken", async () => {
    const r = await memo("Ajji has ten BP tablets left, she takes one every night", [F({ person: "Ajji", title: "ten BP tablets left", kind: "stock", left: 10, per_day: 1, ask: ["Have you got the next strip of BP tablets?"] })]);
    expect(r.followups.map((f) => [f.person, f.title, f.kind, f.event_date, f.ask[0]])).toEqual([["Ajji", "BP tablets", "stock", "2027-01-06", "Have you got the next strip of BP tablets?"]]);
  });

  it("two a day last half as long", async () => {
    const r = await memo("Thatha has twenty sugar tablets left, he takes two a day", [F({ person: "Thatha", title: "sugar tablets", kind: "stock", left: 20, per_day: 2 })]);
    expect(r.followups[0].event_date).toBe("2027-01-06");
    expect(r.followups[0].ask).toEqual(["Have you got more sugar tablets?"]);
  });

  it("without a count it is an ordinary matter, and no day is made up", async () => {
    const r = await memo("Ajji is running low on her BP tablets", [F({ person: "Ajji", title: "BP tablets", kind: "stock", left: 0, per_day: 0 })]);
    expect(r.followups[0].kind).toBeUndefined();
    expect(r.followups[0].event_date).toBe("");
  });
});

describe("payments", () => {
  it("a bill keeps its due day and asks whether it has been paid", async () => {
    const r = await memo("Appa's electricity bill is due on 5 January", [F({ person: "Appa", title: "electricity bill due", kind: "pay", event_date: "2027-01-05", date_phrase: "5 January" })]);
    expect(r.followups.map((f) => [f.title, f.kind, f.event_date, f.ask[0]])).toEqual([["electricity bill", "pay", "2027-01-05", "Has the electricity bill been paid?"]]);
  });

  it("a payment with no day is not a payment reminder", async () => {
    const r = await memo("Amma has to pay her insurance premium sometime", [F({ person: "Amma", title: "insurance premium", kind: "pay" })]);
    expect(r.followups[0].kind).toBeUndefined();
  });
});

describe("the note Kalaji adds about who a memo concerns", () => {
  it("is never kept as something the speaker said", async () => {
    const r = await memo("[This is about Amma.]\nAjji has ten BP tablets left, she takes one every night", [F({ person: "Ajji", title: "BP tablets", kind: "stock", left: 10, per_day: 1 })], [{ person: "Amma", person_own: "", text: "This is about Amma." }], ["Amma"]);
    expect(r.news).toEqual([]);
  });
});

describe("a photographed bill", () => {
  const WORDS = "KAVERI POWER DISTRIBUTION LIMITED\nConsumer name S. Narayana Rao\nBill date 22/12/2026\nNET AMOUNT PAYABLE Rs. 1,840.00\nDUE DATE 05/01/2027";
  const bill = (canned: unknown, caption = "Appa's electricity bill") => withAnswer("read_paper", canned, () => readBill(env, WORDS, caption, NOW, "Asia/Kolkata"));

  it("gives what it is, how much and by when", async () => {
    expect(await bill({ kind: "bill", title: "electricity bill", amount: "Rs. 1,840.00", due: "2027-01-05", person: "Appa" })).toEqual({ title: "electricity bill", amount: "₹1,840", due: "2027-01-05", person: "Appa" });
  });

  it("drops an amount that is not printed on it", async () => {
    expect((await bill({ kind: "bill", title: "electricity bill", amount: "Rs. 2,500", due: "2027-01-05", person: "Appa" }))?.amount).toBe("");
  });

  it("never takes the name printed on the bill as the person", async () => {
    expect((await bill({ kind: "bill", title: "electricity bill", amount: "Rs. 1,840.00", due: "2027-01-05", person: "Narayana Rao" }, ""))?.person).toBe("");
  });

  it("is nothing when the photo is not a bill", async () => {
    expect(await bill({ kind: "other", title: "", amount: "", due: "", person: "" })).toBeNull();
  });
});

describe("a photographed prescription", () => {
  const WORDS = "SHARADA CLINIC\nDate: 20/12/2026\nPatient: Mrs. K. Lalitha\n1. Tab. Telvas 40 mg 1-0-0 30 days\n2. Tab. Glynorm 500 mg 1-0-1 Qty 60\n3. Cap. Vitanew D3 once a week";
  const paper = (medicines: unknown[], caption = "Ajji's medicines") => withAnswer("read_paper", { kind: "medicines", title: "", amount: "", due: "", date: "2026-12-20", person: "Ajji", medicines }, () => readPaper(env, WORDS, caption, NOW, "Asia/Kolkata"));

  it("gives each medicine and how many days it lasts", async () => {
    const r = await paper([
      { name: "Tab. Telvas 40 mg", quantity: 0, per_day: 1, days: 30 },
      { name: "Glynorm 500 mg", quantity: 60, per_day: 2, days: 0 },
    ]);
    expect(r.medicines).toEqual([{ name: "Telvas 40 mg", days: 30 }, { name: "Glynorm 500 mg", days: 30 }]);
    expect([r.person, r.dated, r.bill]).toEqual(["Ajji", "2026-12-20", null]);
  });

  it("lists a medicine with no dose printed, and counts nothing for it", async () => {
    expect((await paper([{ name: "Vitanew D3", quantity: 8, per_day: 0, days: 0 }])).medicines).toEqual([{ name: "Vitanew D3", days: 0 }]);
  });

  it("drops a medicine that is not on the paper", async () => {
    expect((await paper([{ name: "Zentril 10 mg", quantity: 30, per_day: 1, days: 0 }])).medicines).toEqual([]);
  });

  it("never takes the patient's printed name as the person", async () => {
    const r = await withAnswer("read_paper", { kind: "medicines", title: "", amount: "", due: "", date: "", person: "Lalitha", medicines: [{ name: "Telvas 40 mg", quantity: 0, per_day: 1, days: 30 }] }, () => readPaper(env, WORDS, "", NOW, "Asia/Kolkata"));
    expect(r.person).toBe("");
  });
});

describe("someone else is taking care of it", () => {
  it("the question is for them and says whose matter it is", async () => {
    const r = await memo("Akka said she will pay Appa's health insurance premium, it is due on 15 January", [
      F({ person: "Appa", title: "health insurance premium", kind: "pay", event_date: "2027-01-15", date_phrase: "15 January", ask: ["Has the premium been paid?"], told_by: "Akka", handled_by: "Akka" }),
    ]);
    expect(r.followups.map((f) => [f.person, f.handled_by, f.ask[0]])).toEqual([["Appa", "Akka", "Has Appa's health insurance premium been paid?"]]);
  });

  it("keeps the model's question when it already names the person", async () => {
    const r = await memo("Chikkappa is taking Ajji to the eye hospital on Friday", [F({ person: "Ajji", title: "eye hospital visit", event_date: "2027-01-01", date_phrase: "Friday", ask: ["How did Ajji's eye hospital visit go?"], handled_by: "Chikkappa" })]);
    expect(r.followups.map((f) => [f.handled_by, f.ask[0]])).toEqual([["Chikkappa", "How did Ajji's eye hospital visit go?"]]);
  });

  it("a name the memo does not have is nobody", async () => {
    const r = await memo("Appa's health insurance premium is due on 15 January", [F({ person: "Appa", title: "health insurance premium", kind: "pay", event_date: "2027-01-15", date_phrase: "15 January", handled_by: "Akka" })]);
    expect(r.followups[0].handled_by).toBeUndefined();
  });

  it("the person themselves is not someone else", async () => {
    const r = await memo("Appa will pay his health insurance premium on 15 January", [F({ person: "Appa", title: "health insurance premium", kind: "pay", event_date: "2027-01-15", date_phrase: "15 January", handled_by: "Appa" })]);
    expect(r.followups[0].handled_by).toBeUndefined();
  });
});

describe("what to tell the doctor", () => {
  const pick = (numbers: unknown[], notes: string[]) => withAnswer("pick_for_doctor", { numbers }, () => forDoctor(env, "doctor's appointment", notes));

  it("takes the numbers the model gives, at most three, and only ones that exist", async () => {
    expect(await pick([2, 9, 2, 1, 3, 4], ["a", "b", "c", "d"])).toEqual([1, 0, 2]);
  });

  it("asks nobody when nothing was noted", async () => {
    expect(await forDoctor(env, "doctor's appointment", [])).toEqual([]);
  });
});
