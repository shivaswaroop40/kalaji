import { it } from "vitest";
import { Stage } from "./stage";

// The conversation that kalaji.dev/demo replays. Every person and event is invented.
// Run it with `npm run rehearse -- -t "demo page"`; the page takes its lines from the transcript.

it("demo page: one family, from a voice note to the week", async () => {
  const s = new Stage("Demo page story", "2026-12-24T11:30:00+01:00");
  await s.claim();
  // One person, one day.
  await s.user("ಅಜ್ಜಿಗೆ ನಾಳೆ ಬೆಳಗ್ಗೆ ಹತ್ತು ಗಂಟೆಗೆ eye checkup ಇದೆ", { voice: true });
  await s.tap(3);
  await s.user("/link Ajji +91 98765 43210");
  // The day of the checkup: the reminder, the call, and how it went.
  await s.wait();
  await s.tap(1);
  await s.wait();
  await s.user("ಎಲ್ಲಾ normal ಅಂತೆ, ಆರು ತಿಂಗಳು ಬಿಟ್ಟು ಮತ್ತೆ ಬರಬೇಕಂತೆ");
  // Several people in one breath, one of them simply fine.
  await s.user("ಅಮ್ಮಂದು ಮಂಡಿ ಆಪರೇಷನ್ ಆಯ್ತು, ಇನ್ನೊಂದು ನಾಲ್ಕೈದು ದಿನ ಆದ್ಮೇಲೆ ಕೆಲಸ ಶುರು ಮಾಡ್ಬೋದು ಅಂತ ಹೇಳಿದ್ದಾರೆ. ತಾತ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ನನ್ನ friend ವಿಕ್ರಮ್ ಗೆ Monday job interview ಇದೆ. ಅಪ್ಪನ birthday January 14ಕ್ಕೆ, ಪ್ರತಿ ವರ್ಷ ನೆನಪಿಸು.", { voice: true });
  // Before the next call, and the week at a glance.
  await s.user("ಅಜ್ಜಿಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ");
  await s.user("/people");
  await s.user("/week");
  console.log(s.finish());
});
