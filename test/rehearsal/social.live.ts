import { it } from "vitest";
import { Stage } from "./stage";

// Short scenes in four languages, used for screenshots. Every person and event is invented.

const START = "2026-12-24T11:30:00+01:00";

it("S1 Hindi", async () => {
  const s = new Stage("S1 Hindi", START);
  await s.claim();
  await s.user("मम्मी का कल doctor के पास appointment है");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("सब ठीक है बोला doctor ने, अगले महीने फिर दिखाना है");
  await s.wait();
  console.log(s.finish());
});

it("S2 Tamil", async () => {
  const s = new Stage("S2 Tamil", START);
  await s.claim();
  await s.user("அப்பாவுக்கு நாளைக்கு eye checkup இருக்கு");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("எல்லாம் normal-ஆ இருக்குன்னு doctor சொன்னாங்களாம், ஆறு மாசம் கழிச்சு மறுபடியும் வரணுமாம்");
  await s.wait();
  console.log(s.finish());
});

it("S3 Telugu", async () => {
  const s = new Stage("S3 Telugu", START);
  await s.claim();
  await s.user("అక్కకి రేపు job interview ఉంది");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("interview బాగా జరిగిందంట, next week result చెప్తారంట");
  await s.wait();
  console.log(s.finish());
});

it("S4 Malayalam", async () => {
  const s = new Stage("S4 Malayalam", START);
  await s.claim();
  await s.user("അമ്മൂമ്മയ്ക്ക് ഇന്ന് eye appointment ഉണ്ട്, doctor എന്താ പറയുന്നതെന്ന് നോക്കാം.");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.tap(1);
  console.log(s.finish());
});
