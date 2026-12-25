import { it } from "vitest";
import { Stage } from "./stage";

// Every person and event in these scenes is invented.

const START = "2026-12-24T11:30:00+01:00"; // a Thursday, late morning in Stockholm

it("1 memo, reminder, outcome (Kannada)", async () => {
  const s = new Stage("1 Memo, reminder, outcome", START);
  await s.claim();
  await s.user("ಅಮ್ಮನಿಗೆ ನಾಳೆ doctor appointment ಇದೆ");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("doctor ಎಲ್ಲಾ ಚೆನ್ನಾಗಿದೆ ಅಂತ ಹೇಳಿದ್ರಂತೆ, ಮುಂದಿನ ತಿಂಗಳು ಮತ್ತೆ ಬರಬೇಕಂತೆ");
  await s.wait();
  console.log(s.finish());
});

it("2 friend with no name, change, undo", async () => {
  const s = new Stage("2 Friend, change, undo", START);
  await s.claim();
  await s.user("ನನ್ನ friend ಗೆ ನಾಳೆ interview ಇದೆ ಅಂತೆ");
  await s.user("Karthik");
  await s.tap(2);
  await s.user("ನಾಳೆ ಅಲ್ಲ, Saturday");
  await s.user("ಚಿಕ್ಕಮ್ಮ Tata Sky ಬಿಟ್ಟು Airtel ಗೆ switch ಮಾಡ್ತಾರಂತೆ");
  await s.tap(1);
  await s.user("ತಾತ ಚೆನ್ನಾಗಿದ್ದಾರೆ");
  await s.user("ಅಜ್ಜಿಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ");
  console.log(s.finish());
});

it("3 before a call, people, week", async () => {
  const s = new Stage("3 Briefing, people, week", START);
  await s.claim();
  await s.user("ತಾತಂಗೆ ಕಾಲು ನೋವು ಅಂತೆ, ಸಂಜೆ doctor ಹತ್ರ ಹೋಗ್ತಾರೆ");
  await s.user("ಅಪ್ಪನ birthday January 14ಕ್ಕೆ");
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("physio ಮಾಡಿಸ್ಬೇಕು ಅಂತ ಹೇಳಿದ್ರಂತೆ doctor, ಎರಡು ವಾರ");
  await s.user("ತಾತಂಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ");
  await s.user("/people");
  await s.user("/week");
  console.log(s.finish());
});

it("4 Hindi: reminder, later, postpone by reply", async () => {
  const s = new Stage("4 Hindi", START);
  await s.claim();
  await s.user("Karan का Friday को interview है");
  await s.wait();
  await s.user("कल शाम को याद दिलाना", { replyToLast: true });
  await s.wait();
  await s.tap(4);
  console.log(s.finish());
});

it("5 English colleague, forwarded message, demo in Tamil", async () => {
  const s = new Stage("5 English, forwarded, demo", START);
  await s.claim();
  await s.user("Priya is back at work on Monday after her surgery");
  await s.user("ನಾಳೆ ನನಗೆ eye checkup ಇದೆ, ಬೆಳಗ್ಗೆ ಹತ್ತು ಗಂಟೆಗೆ", { from: "Amma" });
  await s.user("/demo");
  await s.tap(3);
  await s.wait();
  await s.tap(1);
  await s.wait();
  console.log(s.finish());
});

it("6 a long real memo right after a demo", async () => {
  const s = new Stage("6 Long memo after a demo", START);
  await s.claim();
  await s.user("/demo");
  await s.tap(1);
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user(
    "ಇವತ್ತು ಅಮ್ಮನ ಜೊತೆ ಮಾತಾಡ್ದೆ. ಅವರದು knee operation ಇತ್ತು. ಚೆನ್ನಾಗಾಯ್ತಂತೆ. ಅಂದ್ರೆ knee replacement ಇದ್ದಿದ್ದು ಇನ್ನೊಂದು 3-4 ದಿನ rest ಕೊಡಬೇಕು ಆಮೇಲಿಂದ ಕೆಲಸ ಮಾಡಬಹುದು ಅಂತ ಹೇಳಿದ್ದಾರೆ. 31ನೇ ತಾರೀಕಿಂದ ಕೆಲಸ ಮಾಡೋಕೆ ಶುರು ಮಾಡ್ತಾರೆ. " +
      "ಅಜ್ಜಿದೇನೋ ಬೆನ್ನು ನೋವು ಇದೆ ಅಂತ ಹೇಳ್ತಿದ್ರು. ತಾತಾ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ಚಿಕ್ಕಮ್ಮ ಕೂಡ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ನನ್ನ friend ಇಂದೇನೋ ಅವನ ಹೆಸರು Vikram ಅಂತ, ಅವನದು ಏನೋ ಹೊಸ ಕೆಲಸದ ಬಗ್ಗೆ ಮಾತಾಡ್ತಾ ಇದ್ದಾನೆ. So that's very interesting. It will be nice to see what happens over there.",
  );
  await s.tap(2);
  await s.user("ಏನ್ ಬದಲಾಯಿಸಬೇಕು ಅಂದ್ರೆ 31ನೇ ತಾರೀಕು ಬೇಡ, ಒಂದೆರಡು ಮೂರು ದಿನ ಹಿಂದೆ ಅದನ್ನ ನೆನಪಿಸು ನನಗೆ.");
  await s.user(".week");
  await s.user("/people");
  await s.wait();
  console.log(s.finish());
});

it("7 news that has already happened, several people", async () => {
  const s = new Stage("7 Operation already done", "2026-12-24T18:45:00+01:00");
  await s.claim();
  await s.user(
    "Okay, ಅಮ್ಮಂದು knee operation ಇವತ್ತು ಆಯ್ತು. ಇನ್ನೊಂದು 4-5 ದಿನ ಬಿಟ್ಟು ಕೆಲಸ ಶುರು ಮಾಡಬಹುದು ಅಂತ doctor ಹೇಳಿದ್ದಾರೆ. ಅಜ್ಜಿದೇನೋ ಬೆನ್ನು ನೋವು ಅಂತ ಹೇಳ್ತಿದ್ರು, ತಾತ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ಚಿಕ್ಕಮ್ಮ is also doing well. " +
      "Although my friend is thinking of changing jobs sometime soon. That might be pretty interesting. Don't know what's gonna happen. I mean he just like expressed his interest. Sigutto ilvo gottilla. Nodona.",
  );
  await s.user("ತಾತಂಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ");
  await s.user("/people");
  await s.user("/week");
  await s.wait();
  await s.wait();
  console.log(s.finish());
});

it("8 one breath, four people, as transcribed", async () => {
  const s = new Stage("8 One breath four people", "2026-12-24T19:00:00+01:00");
  await s.claim();
  await s.user("ಅಜ್ಜಿದು ಇವತ್ತು ಬೆನ್ನು ನೋವು ಅಂತಿದ್ರು ಅಮ್ಮಂದು ಮಂಡಿ ಆಪರೇಷನ್ ಆಯ್ತು ಸೊ ಇನ್ನೊಂದು ನಾಲ್ಕೈದು ದಿನ ಆದ್ಮೇಲಿಂದ ಕೆಲಸ ಶುರು ಮಾಡ್ಬೋದು ಅಂತ ಹೇಳಿದ್ದಾರೆ ಚಿಕ್ಕಮ್ಮನೂ ಚೆನ್ನಾಗಿದ್ದಾರೆ ನನ್ನ ಫ್ರೆಂಡ್ ವಿಕ್ರಮ್ ಏನೋ ಹೊಸ ಕೆಲಸ ಹುಡುಕ್ತೀನಿ ಅಂತ ಹೇಳ್ತಿದ್ದಾನೆ. That's a very interesting de that I have super fund to know what's going to happen about.", { voice: true });
  await s.tap(1);
  console.log(s.finish());
});

it("9 things to do yourself, with times", async () => {
  const s = new Stage("9 To do with times", "2026-12-25T10:00:00+01:00");
  await s.claim();
  await s.user("Uh, nange naale naanu Lakeview Travels ge email kalisbeku, matte Meera ge email kalisbeku. And after that I need to talk to anna. And anna na jote maatadi aadmele I have got to do some work. So maybe at like 3 PM I want to talk to anna. And at 8 AM I want to send the email to Lakeview Travels. So kya karu main?", { voice: true });
  await s.wait();
  await s.wait();
  await s.wait();
  console.log(s.finish());
});

it("10 a stranger gets the demo and nothing else", async () => {
  const s = new Stage("10 Stranger demo only", START, { PUBLIC_DEMO: "true" });
  await s.user("/start demo");
  await s.tap(2);
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("सब ठीक है, doctor ने कहा आँख ठीक हो रही है");
  await s.user("Amma has a doctor appointment tomorrow");
  await s.user("my real private memo about my family", { voice: true });
  await s.user("/people");
  await s.user("/start rehearsal-wrong-code");
  console.log(s.finish());
});

it("11 with the demo switched off a stranger gets silence", async () => {
  const s = new Stage("11 Stranger silence", START, { PUBLIC_DEMO: "false" });
  await s.user("/start demo");
  await s.user("hello");
  console.log(s.finish());
});
