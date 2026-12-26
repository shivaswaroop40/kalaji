import { expect, it } from "vitest";
import { Stage } from "./stage";

// Care is more than appointments: good news, ordinary things, who told you, and one question after the answer.
// Every person and every note is invented.

const START = "2026-12-26T12:00:00+01:00";

it("C1 good and ordinary things are worth asking about too", async () => {
  const s = new Stage("C1 good and ordinary things", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Thatha has started a vegetable garden on the terrace, he planted tomatoes and beans");
  await s.user("Akka got the job! She starts on Monday");
  await s.user("Amma is fine, nothing new");
  // Sunday's summary, Monday's reminder about the job, and then the week is up.
  for (let i = 0; i < 4; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  // The garden has no date and nothing is wrong, and it is still worth a question.
  expect(out).toMatch(/Thatha: [^\n]*garden[^\n]*remind you/i);
  expect(out).toMatch(/Akka: [^\n]*job[^\n]*remind you/i);
  // "Fine, nothing new" stays a note and is never turned into a reminder.
  expect(out).toMatch(/Noted, no reminder:\n• \*\*Amma\*\*/);
  expect(out).not.toMatch(/Amma: [^\n]*remind you/i);
  // Every title is in the language the notes were in.
  expect(out).not.toMatch(/[\u0C80-\u0CFF]{2,}[^\n]*garden/);
});

it("C2 someone who has gone quiet is named with the last thing you heard", async () => {
  const s = new Stage("C2 gone quiet, with a detail", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Chikkamma is back home after her knee operation, it went well");
  // Sunday's summary, the reminder, "how did it go?", and the answer.
  for (let i = 0; i < 3; i++) await s.wait();
  await s.tap(1);
  // Then four Sundays pass without a word about her.
  for (let i = 0; i < 4; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  const last = out.slice(out.lastIndexOf("⏱"));
  expect(last).toMatch(/24 Jan/);
  expect(last).toMatch(/been a while/i);
  // Not a bare name: the last thing heard about her is there to ask about.
  expect(last).toMatch(/• Chikkamma: [^\n]*knee/i);
});

it("C3 news that came through someone else is kept as theirs, and the question does not give them away", async () => {
  const s = new Stage("C3 who told you", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Akka said Appa skipped his heart check-up last week and has not booked a new one");
  await s.user("/people");
  await s.wait();
  await s.wait();
  const out = s.finish();
  console.log(out);
  // It is about Appa, and it says where it came from.
  expect(out).toMatch(/Appa: [^\n]*check-?up/i);
  expect(out).toMatch(/Akka told you this/);
  expect(out).not.toMatch(/Got it\. Akka: /);
  // What is said or drafted for Appa never names Akka.
  const asked = out.match(/^> (?!🔊).*$/gm) ?? [];
  expect(asked.length).toBeGreaterThan(0);
  for (const line of asked) expect(line).not.toMatch(/Akka/);
  for (const line of out.match(/^> 🔊.*$/gm) ?? []) expect(line.replace(/This week you heard[^.]*\./, "")).not.toMatch(/Akka/);
});

it("C4 an answer that sets something going gets one question about it, and only one", async () => {
  const s = new Stage("C4 one follow-up after the answer", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Ajji has her blood pressure check-up tomorrow morning");
  // Sunday's summary, the reminder, then "how did it go?".
  for (let i = 0; i < 3; i++) await s.wait();
  await s.user("I spoke to her. The doctor changed her tablets, she has to take the new ones every night");
  // A week on, the question about the tablets, then "how did it go?" for that.
  for (let i = 0; i < 3; i++) await s.wait();
  await s.user("She says they make her a bit sleepy but the doctor put her on physiotherapy too");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Ajji: [^\n]*tablets[^\n]*remind you/i);
  expect(out).toMatch(/3 Jan[\s\S]*tablets[\s\S]*\?/i);
  // The second answer starts nothing more: one question per matter.
  expect(out.split("Got it. Ajji:").length - 1).toBe(2);
  // "Her" in the answer is Ajji, never a person of its own.
  expect(out).not.toMatch(/Got it\. (Her|She): /);
  expect(out).not.toMatch(/physiotherapy[^\n]*remind you/i);
});

it("C5 with several things open, the Sunday summary says which one to ask about first", async () => {
  // The agent is real: a Sarvam Managed Agent, given the matters without names.
  const s = new Stage("C5 one thing first", START, { WEEKLY_AGENT_ID: "01MAS4ESFG0RMNVJDNRYJ6QY7N" });
  await s.claim();
  await s.user("/language english");
  await s.user("Appa has his heart scan on Monday morning");
  await s.user("Akka's driving test is on Thursday");
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/If you ask about one thing this week:\*\* (Appa · [^\n]*scan|Akka · [^\n]*driving)/i);
});
