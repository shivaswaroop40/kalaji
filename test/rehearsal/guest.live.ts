import { expect, it } from "vitest";
import { Stage } from "./stage";

// An open copy: someone who is not the owner uses the whole bot, within the guest limits.
// Every person and event is invented.

const START = "2026-12-24T11:30:00+01:00";

it("G1 a guest on an open copy", async () => {
  const s = new Stage("G1 a guest on an open copy", START, { PUBLIC_OPEN: "true", GUEST_MEMO_CAP: "2", DAILY_PUBLIC_CAP: "500" });
  await s.user("/start");
  await s.user("ಅಜ್ಜಿಗೆ ನಾಳೆ ಬೆಳಗ್ಗೆ ಹತ್ತು ಗಂಟೆಗೆ eye checkup ಇದೆ", { voice: true });
  await s.user("Appa's birthday is on January 14, remind me every year");
  await s.user("Amma has a dentist appointment on Monday");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("ಎಲ್ಲಾ normal ಅಂತೆ, ಆರು ತಿಂಗಳು ಬಿಟ್ಟು ಮತ್ತೆ ಬರಬೇಕಂತೆ");
  const out = s.finish();
  console.log(out);
  expect(out).toContain("taking it that you are in India");
  expect(out).toContain("That is the limit for today");
  expect(out).not.toContain("only runs a demo");
});

it("G2 a guest on a closed copy still gets only the demo", async () => {
  const s = new Stage("G2 a guest on a closed copy", START, { PUBLIC_DEMO: "true" });
  await s.user("/start");
  await s.user("Amma has a dentist appointment on Monday");
  const out = s.finish();
  console.log(out);
  expect(out).toContain("only runs a demo");
});

it("G3 a guest who sends too much in a day is told once", async () => {
  const s = new Stage("G3 a guest over the day's messages", START, { PUBLIC_OPEN: "true", GUEST_TURN_CAP: "3" });
  for (let i = 0; i < 6; i++) await s.user("/people");
  const out = s.finish();
  console.log(out);
  expect(out.split("That is all I can take from one person today").length - 1).toBe(1);
});
