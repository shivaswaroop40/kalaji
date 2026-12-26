import { expect, it } from "vitest";
import { Stage } from "./stage";

// More of Sarvam inside Kalaji: a photo read by Document AI, a long note written out by Dictate,
// and an open model on Token Factory standing in when Sarvam 105B does not answer.
// Every person, message, slip and ticket is invented.

const START = "2026-12-26T12:00:00+01:00";

it("P1 a photo of an appointment slip, with a caption", async () => {
  const s = new Stage("P1 photo of an appointment slip", START);
  await s.claim();
  await s.user("/language english");
  await s.photo("appointment-slip.jpg", "Ajji");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/What I read/);
  expect(out).toMatch(/Cataract review/i);
  expect(out).toMatch(/Ajji: /);
  expect(out).not.toMatch(/(Mrs\.?|Saraswathi): /);
  expect(out).toMatch(/remind you on 8 January/i);
});

it("P2 a screenshot of what Amma wrote on another app", async () => {
  const s = new Stage("P2 screenshot of a message", START);
  await s.claim();
  await s.user("/language english");
  await s.user("Spoke to Amma today, she sounded fine");
  await s.photo("messages-screenshot.jpg");
  await s.user("/people");
  const out = s.finish();
  console.log(out);
  // Amma is known and her name is at the top of the chat, so Kalaji does not ask who it is about.
  expect(out).not.toMatch(/Who is this about/);
  expect(out).toMatch(/Amma: [^\n]*(test|result)/i);
  expect(out).toMatch(/remind you on Thursday/i);
  // The one who took the screenshot answered "I will call you": that is not a matter of its own.
  expect(out.split("I'll remind you").length - 1).toBe(1);
});

it("P2b a photo of a bus ticket, and Kalaji asks who it is about", async () => {
  const s = new Stage("P2b photo of a bus ticket", START);
  await s.claim();
  await s.user("/language english");
  await s.photo("bus-ticket.jpg");
  await s.user("Appa");
  const out = s.finish();
  console.log(out);
  expect(out).toMatch(/Who is this about/);
  expect(out).toMatch(/Appa: /);
  expect(out).not.toMatch(/(Mr\.?|Ramesh|Chamundi)[^\n]*: [^\n]*remind/);
  expect(out).toMatch(/remind you on 3 January/i);
});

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
