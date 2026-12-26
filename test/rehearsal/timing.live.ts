import { expect, it } from "vitest";
import { Stage } from "./stage";

// The reminder comes when they asked for it, a time can be changed afterwards, and "I need to call
// my mom" is never a dead end. Every person and event is invented.

const START = "2026-12-24T15:35:00+01:00";

it("T1 remind me in ten seconds, then at a time", async () => {
  const s = new Stage("T1 remind me in ten seconds", START);
  await s.claim();
  await s.user("Thatha has his hearing test today, remind me in 10 seconds");
  await s.wait();
  await s.user("Akka has her driving test today");
  await s.tap(2);
  await s.user("Reminder at 3:50");
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/3:35.?pm/i);
  expect(out).toMatch(/3:50.?pm/i);
});

it("T2 a complaint about the time moves the reminder up", async () => {
  const s = new Stage("T2 why would you wait", START);
  await s.claim();
  await s.user("Akka has her driving test today");
  await s.user("It's 3:35, why would you wait till 4:05?");
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/why would you wait[\s\S]*today at 3:3\d.?pm/i);
});

it("T3 calling mom, with nothing saved about her yet", async () => {
  const s = new Stage("T3 calling mom", START);
  await s.claim();
  await s.user("/link Amma +91 98765 43210");
  await s.user("I need to call my mom");
  await s.user("Add a reminder that I have to call and ask about her medical appointment");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  expect(out).not.toContain("nothing saved about mom");
  expect(out).toContain("nothing saved about Amma");
  expect(out).toContain("Amma: medical appointment");
});

it("T4 a part of the day said in the sentence sets the hour", async () => {
  const s = new Stage("T4 a part of the day", START);
  await s.claim();
  await s.user("Amma's knee is hurting again. I'll call her tomorrow evening.");
  await s.user("Akka has her driving test on Monday, remind me on Sunday night");
  await s.user("Ajji has her eye checkup on Saturday evening");
  await s.user("Thatha has his hearing test on Saturday");
  await s.tap(2);
  await s.user("in the evening");
  await s.user("ಅಜ್ಜಿಗೆ ನಾಳೆ ಬೆಳಗ್ಗೆ ಹತ್ತು ಗಂಟೆಗೆ eye checkup ಇದೆ");
  await s.user("/week");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Amma[^\n]*tomorrow at 6(:00)? ?pm/i);
  expect(out).toMatch(/Akka[^\n]*Sun[^\n]*8:30 ?pm/i);
  expect(out).toMatch(/Thatha[^\n]*Sat[^\n]*6(:00)? ?pm/i);
});

it("T5 mom and Amma are one person, and a question gets an answer", async () => {
  const s = new Stage("T5 mom and Amma", START);
  await s.claim();
  await s.user("I spoke to mom, she has a dentist appointment tomorrow");
  await s.user("/link Amma +91 98765 43210");
  await s.user("I need to call my mom now");
  await s.user("where's the call button");
  await s.user("how do I change the time of a reminder?");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  // The link lands on the person already saved, so the briefing carries the button.
  expect(out).toMatch(/I need to call my mom now[\s\S]*wa\.me\/919876543210/);
  // A question is answered, and nothing is saved twice.
  expect(out.split("dentist appointment. I'll remind you").length - 1).toBe(1);
  expect(out).toMatch(/where's the call button\s+\*\*Kalaji:\*\*[^\n]*(link|button)/i);
});

it("T6 a later note moves or cancels what was saved", async () => {
  const s = new Stage("T6 moved and cancelled", START);
  await s.claim();
  await s.user("Amma has a doctor's appointment on Monday");
  await s.user("Akka has a job interview on Wednesday");
  await s.user("Amma also has an eye checkup on Wednesday");
  await s.user("Amma's doctor's appointment got rescheduled to Tuesday");
  await s.user("/people");
  await s.user("Akka's interview got cancelled");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  const end = out.slice(out.lastIndexOf("/people"));
  // The appointment is there once, on Tuesday; the eye checkup is untouched; the interview is gone.
  expect(end).toMatch(/doctor(['’]s)? appointment[\s\S]*Tue/);
  expect(end).not.toMatch(/Mon 28|Monday/);
  expect(end).toMatch(/eye checkup/i);
  expect(end).not.toMatch(/interview\s*\n⏰/i);
});
