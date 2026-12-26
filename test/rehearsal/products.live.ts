import { expect, it } from "vitest";
import { Stage } from "./stage";

// More of Sarvam inside Kalaji: a long note written out by Dictate,
// and an open model on Token Factory standing in when Sarvam 105B does not answer.
// Every person and every note is invented.

const START = "2026-12-26T12:00:00+01:00";

it("P3 a voice note longer than half a minute is written out by Dictate", async () => {
  const s = new Stage("P3 a long voice note", START);
  await s.claim();
  await s.user("/language english");
  await s.recording("long-note.ogg", 32);
  const out = s.finish();
  console.log(out);
  // The whole note in one piece, start to finish, and what was in it.
  expect(out).toMatch(/I just spoke to Amma/);
  expect(out).toMatch(/That is all for today/i);
  expect(out).toMatch(/Thatha/);
  expect(out).toMatch(/hearing test/i);
  expect(out).toMatch(/driving test/i);
});

it("P4 Sarvam 105B is down, and the note is still saved", async () => {
  const s = new Stage("P4 Sarvam 105B is down", START);
  await s.claim();
  await s.user("/language english");
  s.lose105b();
  await s.user("Thatha has his hearing test on Monday morning");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Thatha: hearing test/i);
  expect(out).toMatch(/Monday|28 December/i);
});
