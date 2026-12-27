import { expect, it } from "vitest";
import { Stage } from "./stage";

// Things a parent at home has to keep up with, told to Kalaji by the one who lives away:
// a bill, an insurance premium, tablets that are running out. Every person and every note is invented.

const START = "2026-12-27T12:00:00+01:00";

it("H2 a bill is asked about three days before it is due, and again on the day", async () => {
  const s = new Stage("H2 a bill that is due", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Appa's electricity bill is due on the 5th of every month");
  // Three days before: the reminder, then "how did it go?".
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("He has not paid it yet, he will go tomorrow");
  // Not paid yet: nothing new is saved, and the reminder on the day stands. Sunday's summary comes first.
  for (let i = 0; i < 2; i++) await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("Paid, he went to the office this morning");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Appa: electricity bill\./);
  expect(out).toContain("I'll ask before then, and again on the day");
  expect(out).toMatch(/Sat 2 Jan[\s\S]*Appa's electricity bill is due in a few days/);
  expect(out).toMatch(/has the electricity bill been paid\?/i);
  expect(out).toMatch(/Tue 5 Jan[\s\S]*Appa's electricity bill is due today/);
  expect(out.split("Got it. Appa:").length - 1).toBe(1);
  // Paid: this month's is closed, and next month's is already there.
  expect(out.slice(out.lastIndexOf("/people"))).toMatch(/electricity bill[\s\S]*2 Feb/);
});

it("H3 an insurance premium, said with a date", async () => {
  const s = new Stage("H3 an insurance premium", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Amma's health insurance premium has to be paid by 15 January");
  for (let i = 0; i < 4; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Amma: health insurance premium/);
  expect(out).toMatch(/Tue 12 Jan[\s\S]*premium is due in a few days/);
});

it("H4 tablets: the day they run out is counted, and the question comes before it", async () => {
  const s = new Stage("H4 tablets running out", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Amma has a dentist appointment on Tuesday");
  await s.user("Ajji has ten BP tablets left, she takes one every night");
  await s.user("/people");
  // Amma's appointment and its questions come first, then Sunday's summary, then the tablets.
  for (let i = 0; i < 7; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  // Ten nights from 27 December is 6 January; the question comes three days before.
  expect(out).toMatch(/Ajji: BP tablets/);
  expect(out).toMatch(/lasts until about[^\n]*6 Jan/);
  expect(out).toMatch(/Sun 3 Jan[\s\S]*Ajji's BP tablets will run out in a few days/);
  expect(out).not.toMatch(/How are you feeling/);
  // "She" is Ajji. Nothing is noted about Amma that the speaker did not say.
  expect(out).not.toContain("This is about");
});

it("H5 a photo of a bill: what it is, how much and by when, said aloud and saved", async () => {
  const s = new Stage("H5 a photo of a bill", START);
  await s.claim();
  await s.user("/language english");
  // The caption says whose it is.
  await s.photo("electricity-bill.jpg", "Appa's electricity bill");
  await s.user("/people");
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Appa's electricity bill is (₹|Rs\.? ?)1,840(\.00)?, due [^\n]*5 Jan/);
  expect(out).toMatch(/Got it\. Appa: electricity bill/);
  expect(out).toMatch(/Sat 2 Jan[\s\S]*Appa's electricity bill is due in a few days/);
  // The name printed on the bill is not a person Kalaji keeps.
  expect(out).not.toMatch(/Narayana/);
});

it("H6 a photo with no caption: Kalaji asks whose bill it is", async () => {
  const s = new Stage("H6 a bill with no caption", START);
  await s.claim();
  await s.user("/language english");
  await s.photo("electricity-bill.jpg");
  await s.user("Amma");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Whose electricity bill is this\?/);
  expect(out).toMatch(/Got it\. Amma: electricity bill/);
  expect(out).not.toMatch(/Narayana/);
});
