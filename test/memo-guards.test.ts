import { describe, expect, it } from "vitest";
import { isFine, languageOfScript, mentions, namesADay, oneMatter, ownsDate, ownsMatter, ownsWords, withoutDay } from "../src/sarvam";

// An invented family, in the shape of a real memo: several people, one day each for two of them.
const memo =
  "ಇವತ್ತು ಬೆಳಗ್ಗೆ ಅತ್ತೆಗೆ call ಮಾಡಿದ್ದೆ. ಅವರು ಚೆನ್ನಾಗಿದ್ದಾರೆ, ಆದ್ರೆ ಸ್ವಲ್ಪ ಹಲ್ಲು ನೋವ್ತಿದೆ. So dentist ಹತ್ರ appointment ತಗೊಂಡಿದೀನಿ ಅಂತ. " +
  "ಅಜ್ಜಿ ಹುಷಾರಾಗಿದ್ದಾರೆ, ತಾತನು ಹುಷಾರಾಗಿದ್ದಾರೆ. ದೊಡ್ಡಮ್ಮ ಹೇಳ್ತಿದ್ರು ಸ್ವಲ್ಪ ಕಾಲು ನೋವಿದೆ, ಅದಕ್ಕೆ oil ಹಚ್ಕೋಬೇಕು. Oil ಇನ್ನು ಬಂದಿಲ್ಲ. Monday... ಬರುತ್ತೆ ಅಂತ ಹೇಳಿದ್ದಾರೆ.\n" +
  "ನನ್ನ friend ವಿಕ್ರಮ್ ಒಂದು ಹೊಸ ಕೆಲಸ fix ಆಯ್ತು.\nಯಾವ company ಅಂತ ಕೇಳ್ದೆ, ಅದಕ್ಕೆ ನಿನಗೆ ನಾನು Tuesday call ಮಾಡ್ತೀನಿ, ಎಲ್ಲಾ ಹೇಳ್ತೀನಿ ಅಂತ.";

const people = [
  { person: "Atte", person_own: "ಅತ್ತೆಗೆ" },
  { person: "Ajji", person_own: "ಅಜ್ಜಿ" },
  { person: "Thatha", person_own: "ತಾತನು" },
  { person: "Doddamma", person_own: "ದೊಡ್ಡಮ್ಮ" },
  { person: "Vikram", person_own: "ವಿಕ್ರಮ್" },
];

describe("a day belongs to the person it was said about", () => {
  it("finds where each person is mentioned", () => {
    expect(mentions(people[0], memo).length).toBe(1);
    expect(mentions({ person: "Nobody", person_own: "ಮಾವ" }, memo).length).toBe(0);
  });

  it("keeps Monday with the person named last before it, and takes it from anyone else", () => {
    expect(ownsDate({ ...people[3], date_phrase: "Monday" }, people, memo)).toBe(true);
    expect(ownsDate({ ...people[0], date_phrase: "Monday" }, people, memo)).toBe(false);
    expect(ownsDate({ ...people[4], date_phrase: "Tuesday" }, people, memo)).toBe(true);
    expect(ownsDate({ ...people[3], date_phrase: "Tuesday" }, people, memo)).toBe(false);
  });

  it("prefers the person in the same sentence, even when the day comes first", () => {
    const m = "ಅಮ್ಮ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ಗುರುವಾರ ಅಜ್ಜಿದು eye appointment ಇದೆ.";
    const two = [{ person: "Amma", person_own: "ಅಮ್ಮ" }, { person: "Ajji", person_own: "ಅಜ್ಜಿದು" }];
    expect(ownsDate({ ...two[1], date_phrase: "ಗುರುವಾರ" }, two, m)).toBe(true);
    expect(ownsDate({ ...two[0], date_phrase: "ಗುರುವಾರ" }, two, m)).toBe(false);
  });

  it("does not judge when it cannot", () => {
    const one = [{ person: "Amma", person_own: "ಅಮ್ಮನಿಗೆ" }];
    expect(ownsDate({ ...one[0], date_phrase: "ನಾಳೆ" }, one, "ಅಮ್ಮನಿಗೆ ನಾಳೆ doctor appointment ಇದೆ")).toBe(true);
    expect(ownsDate({ ...people[0], date_phrase: "next Monday" }, people, memo)).toBe(true);
    expect(ownsDate({ ...people[0], date_phrase: "" }, people, memo)).toBe(true);
    const both = "Amma and Ajji both have appointments on Thursday.";
    const pair = [{ person: "Amma", person_own: "Amma" }, { person: "Ajji", person_own: "Ajji" }];
    expect(ownsDate({ ...pair[0], date_phrase: "Thursday" }, pair, both)).toBe(true);
    expect(ownsDate({ ...pair[1], date_phrase: "Thursday" }, pair, both)).toBe(true);
  });
});

describe("a matter belongs to the person it was said about", () => {
  it("does not let one person's pain be pinned on the others", () => {
    expect(ownsMatter({ ...people[3], title_own: "ಕಾಲು ನೋವಿದೆ, oil ಹಚ್ಕೋಬೇಕು" }, people, memo)).toBe(true);
    expect(ownsMatter({ ...people[1], title_own: "ಕಾಲು ನೋವಿದೆ, oil ಹಚ್ಕೋಬೇಕು" }, people, memo)).toBe(false);
    expect(ownsMatter({ ...people[2], title_own: "ಕಾಲು ನೋವಿದೆ" }, people, memo)).toBe(false);
    expect(ownsMatter({ ...people[0], title_own: "ಹಲ್ಲು ನೋವ್ತಿದೆ" }, people, memo)).toBe(true);
    expect(ownsMatter({ ...people[0], title_own: "dentist ಹತ್ರ appointment" }, people, memo)).toBe(true);
    expect(ownsMatter({ ...people[4], title_own: "ಹೊಸ ಕೆಲಸ fix" }, people, memo)).toBe(true);
    expect(ownsMatter({ ...people[4], title_own: "company" }, people, memo)).toBe(true);
    expect(ownsMatter({ ...people[1], title_own: "ಹುಷಾರಾಗಿದ್ದಾರೆ" }, people, memo)).toBe(true);
  });

  it("keeps a matter when two people share its sentence, or the name comes just after", () => {
    const m = "Doddamma was saying Ajji has a back pain. The eye test is tomorrow. That is for Thatha.";
    const three = [{ person: "Doddamma", person_own: "Doddamma" }, { person: "Ajji", person_own: "Ajji" }, { person: "Thatha", person_own: "Thatha" }];
    expect(ownsMatter({ ...three[1], title_own: "back pain" }, three, m)).toBe(true);
    expect(ownsMatter({ ...three[2], title_own: "eye test" }, three, m)).toBe(true);
    expect(ownsMatter({ ...three[0], title_own: "something else entirely" }, three, m)).toBe(true);
  });
});

describe("one matter, and people who are simply fine", () => {
  it("cuts a title to its first matter", () => {
    expect(oneMatter("leg pain and doctor appointment")).toBe("leg pain");
    expect(oneMatter("back pain, oil")).toBe("back pain");
    expect(oneMatter("switching to Airtel")).toBe("switching to Airtel");
    expect(oneMatter("job interview")).toBe("job interview");
  });

  it("tells well from unwell", () => {
    for (const t of ["ಹುಷಾರಾಗಿದ್ದಾರೆ", "ಚೆನ್ನಾಗಿದ್ದಾರೆ", "ಆರಾಮಾಗಿದ್ದಾರೆ", "doing well", "is fine", "ठीक है", "நல்லா இருக்காங்க", "బాగున్నారు"]) expect(isFine(t), t).toBe(true);
    for (const t of ["ಹುಷಾರಿಲ್ಲ", "ಚೆನ್ನಾಗಿಲ್ಲ", "ಹುಷಾರ್ ಇಲ್ಲ", "not well", "isn't fine", "ठीक नहीं है", "ಕಾಲು ನೋವ್ತಿದೆ", "leg pain", "ಚೆನ್ನಾಗಿದ್ದಾರೆ ಆದ್ರೆ ಕಾಲು ನೋವು", "eye checkup", "ಹುಷಾರಾಗ್ತಿದ್ದಾರೆ"]) expect(isFine(t), t).toBe(false);
  });
});

describe("a question kept for later", () => {
  it("is refused when it names a day that will have passed", () => {
    expect(namesADay("कल का appointment कैसा रहा?")).toBe(true);
    expect(namesADay("ನಾಳೆಯ checkup ಹೇಗಾಯ್ತು?")).toBe(true);
    expect(namesADay("How did today's interview go?")).toBe(true);
    expect(namesADay("Did it go well yesterday?")).toBe(true);
  });
  it("is kept when it names none", () => {
    expect(namesADay("Doctor ने क्या कहा?")).toBe(false);
    expect(namesADay("Doctor ಏನು ಹೇಳಿದ್ರು?")).toBe(false);
    expect(namesADay("कलम मिल गई?")).toBe(false);
  });
});

describe("review fixes", () => {
  it("hears a negative that comes after the word for well", () => {
    expect(isFine("ಕಣ್ಣು ಚೆನ್ನಾಗಿ ಕಾಣ್ತಿಲ್ಲ")).toBe(false);
    expect(isFine("ಚೆನ್ನಾಗಿ ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ")).toBe(false);
    expect(isFine("तबीयत ठीक नही है")).toBe(false);
    expect(isFine("ಎಲ್ಲ ಚೆನ್ನಾಗಿದೆ")).toBe(true);
    expect(isFine("ಮನೇಲಿ ಎಲ್ಲ ಆರಾಮ")).toBe(true);
    expect(isFine("ಚೆನ್ನಾಗಿದ್ದಾರೆ")).toBe(true);
    expect(isFine("ಮೈ ಚೆನ್ನಾಗಿಲ್ವಂತೆ")).toBe(false);
    expect(isFine("உடம்பு நல்லாயில்ல")).toBe(false);
  });

  it("knows more ways to name a day, and does not take you for yesterday", () => {
    for (const q of ["రేపటి interview ఎలా జరిగింది?", "ಇಂದಿನ meeting ಹೇಗಾಯ್ತು?", "ನಾಳಿನ interview ಹೇಗಾಯ್ತು?", "ఈ రోజు doctor ఏం చెప్పారు?", "আজকের interview কেমন হলো?", "आजचा interview कसा झाला?", "ଆଜି doctor କ'ଣ କହିଲେ?"]) expect(namesADay(q), q).toBe(true);
    for (const q of ["Doctor నిన్ను ఏం అడిగారు?", "आजी, doctor काय म्हणाले?", "ಇಂದುಮತಿ, interview ಹೇಗಾಯ್ತು?"]) expect(namesADay(q), q).toBe(false);
  });

  it("takes the day out of an English question only where the sentence stands without it", () => {
    expect(withoutDay("How did tomorrow's interview go?")).toBe("How did the interview go?");
    expect(withoutDay("What did the doctor say today?")).toBe("What did the doctor say?");
    expect(withoutDay("How was today?")).toBe("How was today?");
    expect(withoutDay("What did the doctor say?")).toBe("What did the doctor say?");
  });

  it("does not call a memo Urdu for one borrowed word or a stray mark", () => {
    expect(languageOfScript("दादी ने कहा ان شاء اللہ सब ठीक हो जाएगा")).toBe(null);
    expect(languageOfScript("\ufeffAmma has an appointment tomorrow")).toBe(null);
    expect(languageOfScript("امی کا کل appointment ہے")).toBe("ur-IN");
    expect(languageOfScript("ৰাহুলৰ কাইলৈ interview আছে")).toBe("as-IN");
    expect(languageOfScript("দিদার আজ appointment আছে")).toBe(null);
    expect(languageOfScript("Ammi's operation is tomorrow, ان شاء اللہ it goes well")).toBe(null);
    expect(languageOfScript("Hello، how are you؟")).toBe(null);
  });

  it("finds a person named again with another ending", () => {
    const memo = "ಅಮ್ಮ ಚೆನ್ನಾಗಿದ್ದಾರೆ. ಅಜ್ಜಿ ಬೆನ್ನು ನೋವು ಅಂತಿದ್ರು. Doctor ಹತ್ರ ಹೋಗ್ಬೇಕಂತೆ. ಅಜ್ಜಿಗೆ ನಾಳೆ call ಮಾಡ್ಬೇಕು.";
    expect(mentions({ person: "Ajji", person_own: "ಅಜ್ಜಿಗೆ" }, memo).length).toBe(2);
    expect(mentions({ person: "Amma", person_own: "ಅಮ್ಮನಿಗೆ" }, "ಅಮ್ಮ ಬಂದ್ರು. ಅಮ್ಮನಿಗೆ ನಾಳೆ checkup.").length).toBe(2);
    const people = [{ person: "Amma", person_own: "ಅಮ್ಮ" }, { person: "Ajji", person_own: "ಅಜ್ಜಿಗೆ" }];
    expect(ownsWords(people[1], "ಬೆನ್ನು ನೋವು", people, memo)).toBe(true);
    expect(ownsWords(people[0], "ಬೆನ್ನು ನೋವು", people, memo)).toBe(false);
    // A name inside a longer word is someone or something else.
    expect(mentions({ person: "Amma", person_own: "ಅಮ್ಮನಿಗೆ" }, "ಅಮ್ಮಮ್ಮನಿಗೆ ಗುರುವಾರ eye operation ಇದೆ. ಅಮ್ಮನಿಗೆ ಕಾಲು ನೋವು.").length).toBe(1);
    expect(mentions({ person: "Ravi", person_own: "ರವಿಗೆ" }, "ರವಿವಾರ ರವಿಗೆ interview ಇದೆ.").length).toBe(1);
    expect(mentions({ person: "Gowri", person_own: "ಗೌರಿಗೆ" }, "ಗೌರಿ ಬೆನ್ನು ನೋವು ಅಂತಿದ್ಲು. ಗೌರಿಗೆ ನಾಳೆ call ಮಾಡ್ಬೇಕು.").length).toBe(2);
  });

  it("ends an Urdu sentence at its own full stop", () => {
    const memo = "امی ٹھیک ہیں۔ جمعرات کو دادی کا eye appointment ہے۔";
    const people = [{ person: "Ammi", person_own: "امی" }, { person: "Dadi", person_own: "دادی" }];
    expect(ownsWords(people[0], "جمعرات", people, memo)).toBe(false);
    expect(ownsWords(people[1], "جمعرات", people, memo)).toBe(true);
  });

  it("does not judge what only the English rendering says, nor a forwarded 'my'", () => {
    const people = [{ person: "Ajji", person_own: "ಅಜ್ಜಿ" }, { person: "Vikram", person_own: "ವಿಕ್ರಮ್" }];
    const mixed = "ಅಜ್ಜಿ ಕಣ್ಣಿನ ಆಪರೇಷನ್ ಸೋಮವಾರ. ವಿಕ್ರಮ್ interview ಇದೆ.\n[The same in English: Ajji has her eye operation on Monday. Vikram has an interview.]";
    expect(ownsWords(people[0], "Monday", people, mixed)).toBe(true);
    const fwd = "[This message was sent to the speaker by Amma. The words below are Amma's own.]\nAppa's check-up is on Monday. My eye test is on Thursday.";
    const two = [{ person: "Amma", person_own: "Amma" }, { person: "Appa", person_own: "Appa" }];
    expect(ownsWords(two[0], "Thursday", two, fwd)).toBe(true);
    // The sender's own things are the sender's, whoever else the sentence names.
    expect(ownsWords(two[0], "Monday", two, fwd)).toBe(true);
    expect(ownsWords(two[1], "Thursday", two, fwd)).toBe(true);
  });
});
