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

it("H7 someone else is taking care of it: the question is for them", async () => {
  const s = new Stage("H7 who is handling it", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Akka said she will pay Appa's health insurance premium, it is due on 15 January");
  await s.user("Chikkappa is taking Ajji to the eye hospital on Friday");
  // Friday: Ajji's visit. Then the Sundays, and the premium three days before it is due.
  for (let i = 0; i < 10; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Appa: health insurance premium/);
  expect(out).toContain("Akka is taking care of it, so the question will be for Akka");
  expect(out).toMatch(/> Akka, [^\n]*Appa's[^\n]*premium[^\n]*\?/i);
  expect(out).toMatch(/> Chikkappa, [^\n]*Ajji's[^\n]*\?/i);
  // The matter stays Appa's and Ajji's: nobody is asked about Akka or Chikkappa.
  expect(out).not.toMatch(/Got it\. (Akka|Chikkappa):/);
});

it("H8 a photo of a printed prescription: each medicine, and a question before it runs out", async () => {
  const s = new Stage("H8 a prescription", START);
  await s.claim();
  await s.user("/language english");
  await s.photo("prescription.jpg", "Ajji's medicines");
  await s.user("/people");
  // The 15-day one runs out on 4 January: asked about three days before.
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toContain("Ajji's medicines, as printed");
  // Dated 20 December: thirty days last until 19 January, fifteen until 4 January.
  expect(out).toMatch(/Telvas 40 mg[^\n]*19 Jan/);
  expect(out).toMatch(/Glynorm 500 mg[^\n]*19 Jan/);
  expect(out).toMatch(/Calcirose 500 mg[^\n]*4 Jan/);
  expect(out).toMatch(/Fri 1 Jan[\s\S]*Ajji's Calcirose 500 mg will run out in a few days/);
  // The patient's printed name and the doctor's are not people Kalaji keeps.
  expect(out).not.toMatch(/Got it[^\n]*(Lalitha|Meera|Kulkarni)/);
});

it("H9 /month: what falls due at home, by person", async () => {
  const s = new Stage("H9 the month at home", "2027-01-02T12:00:00+01:00");
  await s.claim();
  await s.user("/language english");
  await s.user("/month");
  await s.user("Appa's electricity bill is due on the 5th of every month");
  await s.user("Amma's health insurance premium has to be paid by 15 January");
  await s.user("Ajji has twenty BP tablets left, she takes one every night");
  await s.user("Amma has an eye check-up on 20 January");
  await s.user("Thatha's birthday is on 3 March");
  await s.user("/month");
  // Sunday 3 January is the first Sunday of the month: the weekly summary carries the month too.
  await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toContain("Nothing falls due at home this month");
  const month = out.slice(out.lastIndexOf("**You:** /month"));
  expect(month).toMatch(/This month at home/);
  expect(month).toMatch(/Appa[^\n]*electricity bill \((Tuesday|5 Jan)\)/);
  expect(month).toMatch(/Amma[^\n]*health insurance premium \(15 Jan\)[^\n]*eye check-up \(20 Jan\)/);
  expect(month).toMatch(/Ajji[^\n]*BP tablets \(22 Jan\)/);
  // March is not this month.
  expect(month.slice(0, month.indexOf("Sun 3 Jan"))).not.toMatch(/Thatha/);
  expect(out).toMatch(/Sun 3 Jan[\s\S]*Your week[\s\S]*This month at home/);
});

it("H10 the day before a doctor's visit: what was noted that the doctor should hear", async () => {
  const s = new Stage("H10 before the doctor", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Amma said her knee hurts when she climbs the stairs");
  await s.user("Amma went to the temple with her friends yesterday");
  await s.user("Amma has a doctor's appointment on 5 January");
  // The knee and the temple get their own questions first; then Sunday, the note on the 4th, and the day itself.
  for (let i = 0; i < 9; i++) await s.wait();
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Mon 4 Jan[\s\S]*Amma's doctor('s)? appointment is tomorrow/);
  expect(out).toContain("Worth telling the doctor, from what you noted:");
  const note = out.slice(out.indexOf("Worth telling the doctor"), out.indexOf("Tue 5 Jan"));
  expect(note).toMatch(/knee/i);
  expect(note).not.toMatch(/temple/i);
});
