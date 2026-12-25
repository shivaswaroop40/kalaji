import { describe, expect, it } from "vitest";
import { degenerate, grounded, named, inScriptOf, tidyName, tidyTitle, withoutDate } from "../src/sarvam";

describe("a matter must come from the memo", () => {
  it("keeps what the speaker said", () => {
    expect(grounded("ಕಾಲು ನೋವು", "ತಾತಂಗೆ ಕಾಲು ನೋವು ಅಂತೆ, ಸಂಜೆ doctor ಹತ್ರ ಹೋಗ್ತಾರೆ")).toBe(true);
    expect(grounded("ಅಪ್ಪನ birthday", "ಅಪ್ಪನ birthday January 14ಕ್ಕೆ")).toBe(true);
    expect(grounded("back at work", "Priya is back at work on Monday after her surgery")).toBe(true);
  });
  it("drops a matter the speaker never mentioned", () => {
    expect(grounded("ಕಣ್ಣಿನ appointment", "ತಾತಂಗೆ call ಮಾಡ್ತಿದ್ದೀನಿ")).toBe(false);
  });
  it("lets an entry through when there are no words to check", () => {
    expect(grounded("", "anything")).toBe(true);
  });
});

describe("the model's own-language wording is checked before it is used", () => {
  it("takes the day out of a title", () => {
    expect(withoutDate("January 14ಕ್ಕೆ birthday")).toBe("birthday");
    expect(withoutDate("ಅಪ್ಪನ birthday")).toBe("ಅಪ್ಪನ birthday");
  });
  it("refuses a question in the wrong script", () => {
    expect(inScriptOf("Interview ಹೇಗಾಯ್ತು?", "hi-IN")).toBe(false);
    expect(inScriptOf("Interview कैसा रहा?", "hi-IN")).toBe(true);
    expect(inScriptOf("Doctor ಏನು ಹೇಳಿದ್ರು?", "kn-IN")).toBe(true);
    expect(inScriptOf("How did it go?", "en-IN")).toBe(true);
  });
});

describe("names and titles look alike everywhere", () => {
  it("tidies them", () => {
    expect(tidyName("snehita")).toBe("Snehita");
    expect(tidyTitle("Job Interview")).toBe("job interview");
    expect(tidyTitle("switching to Airtel")).toBe("switching to Airtel");
  });
});

describe("a person must be in the memo", () => {
  const memo = "ಅಜ್ಜಿದು ಇವತ್ತು ಬೆನ್ನು ನೋವು ಅಂತಿದ್ರು ಅಮ್ಮಂದು ಮಂಡಿ ಆಪರೇಷನ್ ಆಯ್ತು ಚಿಕ್ಕಮ್ಮನೂ ಚೆನ್ನಾಗಿದ್ದಾರೆ ನನ್ನ ಫ್ರೆಂಡ್ ವಿಕ್ರಮ್";
  it("keeps the people who were mentioned", () => {
    expect(named({ person: "Ajji", person_own: "ಅಜ್ಜಿದು" }, memo)).toBe(true);
    expect(named({ person: "Chikkamma", person_own: "ಚಿಕ್ಕಮ್ಮನೂ" }, memo)).toBe(true);
    expect(named({ person: "Vikram", person_own: "ವಿಕ್ರಮ್" }, memo)).toBe(true);
    expect(named({ person: "Priya", person_own: "" }, "Priya is back at work on Monday")).toBe(true);
  });
  it("drops a relative nobody mentioned", () => {
    expect(named({ person: "Thatha", person_own: "ತಾತ" }, memo)).toBe(false);
    expect(named({ person: "Ajja", person_own: "ಅಜ್ಜ" }, memo)).toBe(false);
    expect(named({ person: "Thatha", person_own: "" }, memo)).toBe(false);
  });
});

describe("a transcript of dots is not a transcript", () => {
  it("spots it", () => {
    expect(degenerate("...\n...\n...\n...\n...\nQuestion: I need to talk...\n...")).toBe(true);
    expect(degenerate("And after that I need to talk to anna.")).toBe(false);
    expect(degenerate("ಅಮ್ಮನಿಗೆ ನಾಳೆ doctor appointment ಇದೆ")).toBe(false);
    expect(degenerate("ಏನ್ ಬದಲಾಯಿಸಬೇಕು ಅಂದ್ರೆ 31ನೇ ತಾರೀಕು ಬೇಡ, ಒಂದೆರಡು ಮೂರು ದಿನ ಹಿಂದೆ ಅದನ್ನ ನೆನಪಿಸು ನನಗೆ.")).toBe(false);
    expect(degenerate("दादी का आज eye appointment है, देखना है doctor क्या कहते हैं।")).toBe(false);
    expect(degenerate("பாட்டிக்கு இன்னைக்கு eye appointment இருக்கு")).toBe(false);
  });
});
