import { describe, expect, it } from "vitest";
import { fitsScript, sameName, settleName } from "../src/names";

// Correct names in the forms a Kannada sentence puts them in. None of these may be rewritten.
const RIGHT: [string, string][] = [
  ["Amma", "ಅಮ್ಮನಿಂದ"], ["Ajji", "ಅಜ್ಜಿದೇನೋ"], ["Thammaiah", "ತಮ್ಮಯ್ಯ"], ["Ammu", "ಅಮ್ಮು"], ["Amma", "ಅಮ್ಮನವರಿಗೆ"], ["Amma", "ಅಮ್ಮನ ಜೊತೆ"], ["Amma", "ಅಮ್ಮನಿಗೋಸ್ಕರ"], ["Amma", "ಅಮ್ಮನ"], ["Amma", "ನಮ್ಮಮ್ಮ"], ["Amma", "ನಮ್ಮ ಅಮ್ಮ"],
  ["Appa", "ಅಪ್ಪನಿಂದ"], ["Ajji", "ಅಜ್ಜಿಯವರ"], ["Ajji", "ಅಜ್ಜಿಯ"], ["Ajji", "ನಮ್ಮಜ್ಜಿ"], ["Ajja", "ಅಜ್ಜನಿಗೆ"], ["Thatha", "ತಾತನಿಂದ"], ["Tata", "ತಾತಂಗೆ"], ["Thatha", "ತಾತ ಅವರಿಗೆ"],
  ["Atte", "ಅತ್ತೆಯವರಿಗೆ"], ["Athe", "ಅತ್ತೆಗೆ"], ["Maava", "ಮಾವನ ಜೊತೆ"], ["Mava", "ಮಾವ"], ["Chikkappa", "ಚಿಕ್ಕಪ್ಪನಿಂದ"], ["Doddamma", "ದೊಡ್ಡಮ್ಮನಿಗೆ"], ["Akka", "ಅಕ್ಕನ"],
  ["Anna", "ಅಣ್ಣನಿಂದ"], ["Thamma", "ತಮ್ಮನಿಗೆ"], ["Thangi", "ತಂಗಿ ಜೊತೆ"], ["Attige", "ಅತ್ತಿಗೆಗೆ"],
  ["Tanush", "ತನುಷ್‌ನಿಂದ"], ["Vikram", "ವಿಕ್ರಮ್‌ಗೆ"], ["Vikram", "ವಿಕ್ರಂಗೆ"], ["Lakshmi", "ಲಕ್ಷ್ಮಿಯವರ"], ["Krishna", "ಕೃಷ್ಣನಿಂದ"], ["Shwetha", "ಶ್ವೇತಾ ಜೊತೆ"],
  ["Raghu", "ರಘುಗೆ"], ["Pooja", "ಪೂಜಾ ಜೊತೆ"], ["Keerthi", "ಕೀರ್ತಿ ಅವರಿಗೆ"], ["Sudeep", "ಸುದೀಪ್ ಜೊತೆ"], ["Manjunath", "ಮಂಜುನಾಥನಿಂದ"], ["Girish", "ಗಿರೀಶ್‌ಗೆ"],
  ["Deepa", "ದೀಪಾ ಅವರ"], ["Suresh", "ಸುರೇಶನಿಗೆ"], ["Ramesh", "ರಮೇಶ್‌ನಿಂದ"], ["Priya", "ಪ್ರಿಯಾಗೆ"], ["Kavya", "ಕಾವ್ಯಾ"], ["Nithya", "ನಿತ್ಯಾ ಜೊತೆ"], ["Harish", "ಹರೀಶ್‌ಗೆ"],
  ["Yashas", "ಯಶಸ್‌ಗೆ"], ["Chethan", "ಚೇತನ್ ಜೊತೆ"], ["Gowri", "ಗೌರಿಗೆ"], ["Gowri", "ಗೌರಿಯವರ"], ["Sowmya", "ಸೌಮ್ಯ ಜೊತೆ"], ["Hari", "ಹರಿಗೆ"], ["Bindu", "ಬಿಂದು"], ["Ravi", "ರವಿಗೆ"],
  ["John", "ಜಾನ್‌ಗೆ"], ["Tom", "ಟಾಮ್‌ಗೆ"], ["Gowtham", "ಗೌತಮ್‌ಗೆ"], ["Vijay", "ವಿಜಯ"], ["Arjun", "ಅರ್ಜುನ"], ["Amrutha", "ಅಮೃತಾ"], ["Rao", "ರಾವ್"],
  ["Aunty", "ಆಂಟಿ ಜೊತೆ"], ["Uncle", "ಅಂಕಲ್‌ನಿಂದ"], ["Doctor", "ಡಾಕ್ಟರ್ ಅವರಿಗೆ"], ["Dr", "ಡಾಕ್ಟರ್"], ["Sir", "ಸರ್"], ["Sir", "ನಮ್ಮ ಸರ್"], ["Madam", "ಮೇಡಂ"], ["Madam", "ಮೇಡಮ್‌ಗೆ"],
  ["Teacher", "ಟೀಚರ್‌ಗೆ"], ["Teacher", "ನನ್ನ ಟೀಚರ್"], ["Sharma Sir", "ಶರ್ಮಾ ಸರ್"], ["Geetha Teacher", "ಗೀತಾ ಟೀಚರ್"], ["Manager", "ನನ್ನ ಮ್ಯಾನೇಜರ್"],
  ["David", "ಡೇವಿಡ್"], ["James", "ಜೇಮ್ಸ್"], ["Mary", "ಮೇರಿ"], ["Peter", "ಪೀಟರ್"], ["Michael", "ಮೈಕಲ್"], ["George", "ಜಾರ್ಜ್"], ["Grace", "ಗ್ರೇಸ್"], ["Francis", "ಫ್ರಾನ್ಸಿಸ್"],
  ["Christina", "ಕ್ರಿಸ್ಟಿನಾ"], ["Alice", "ಆಲಿಸ್"], ["Mummy", "ಮಮ್ಮಿಗೆ"], ["Daddy", "ಡ್ಯಾಡಿ"],
];

// Names the letters do not spell, and what the letters do spell.
const WRONG: [string, string, string, string][] = [
  ["Tunu", "ತನುಷ್", "ತನುಷ್ ಬಂದ", "Tanush"],
  ["Tinesh", "ತನುಷ್‌ಗೆ", "ತನುಷ್‌ಗೆ ನಾಳೆ interview ಇದೆ", "Tanush"],
  ["Ajja", "ಅಜ್ಜಿದು", "ಅಜ್ಜಿದು ಇವತ್ತು ಬೆನ್ನು ನೋವು ಅಂತಿದ್ರು. ಅಜ್ಜ ಚೆನ್ನಾಗಿದ್ದಾರೆ", "Ajji"],
  ["Ajja", "ಅಜ್ಜಿಯ", "ಅಜ್ಜಿಯ ಕಾಲು ನೋವು ಹೇಗಿದೆ ಅಂತ ಕೇಳಬೇಕು", "Ajji"],
  ["Grandma", "ಅಜ್ಜಿಗೆ", "ಅಜ್ಜಿಗೆ ನಾಳೆ eye checkup ಇದೆ, ಅಜ್ಜ ಕರ್ಕೊಂಡು ಹೋಗ್ತಾರೆ", "Ajji"],
  ["Amma", "ಚಿಕ್ಕಮ್ಮನಿಗೆ", "ಚಿಕ್ಕಮ್ಮನಿಗೆ ನಾಳೆ operation ಇದೆ", "Chikkamma"],
  ["Aunt", "ಚಿಕ್ಕಮ್ಮ", "ಚಿಕ್ಕಮ್ಮ ಚಿಕ್ಕ ಮನೆಗೆ shift ಆಗ್ತಿದ್ದಾರೆ", "Chikkamma"],
  ["Mother-in-law", "ಅತ್ತೆಗೆ", "ಅತ್ತೆಗೆ ಹುಷಾರಿಲ್ಲ, ಅತ್ತ ಕಡೆ ಹೋಗಬೇಕು", "Atte"],
  ["Akka", "ಅಮ್ಮನಿಂದ", "ಅಮ್ಮನಿಂದ call ಬಂತು", "Amma"],
  ["Ajja", "ಅಜ್ಜಿದೇನೋ", "ಅಜ್ಜಿದೇನೋ ಬೆನ್ನು ನೋವು ಅಂತಿದ್ರು", "Ajji"],
  ["Akka", "ಅಮ್ಮನ", "ಅಮ್ಮನ report ಬಂತು", "Amma"],
  ["Atte", "ಅತ್ತಿಗೆಗೆ", "ಅತ್ತಿಗೆಗೆ ನಾಳೆ function ಇದೆ", "Attige"],
  ["Thangi", "ತಾತಂಗೆ", "ತಾತಂಗೆ ಹುಷಾರಿಲ್ಲ", "Thatha"],
  ["Hari", "ಹರಿಣಿಗೆ", "ಹರಿಣಿಗೆ ನಾಳೆ exam ಇದೆ", "Harini"],
  ["Uma", "ಅಮ್ಮ", "ಅಮ್ಮ ಬಂದ್ರು", "Amma"],
  ["ಅಮ್ಮ", "ಅಮ್ಮನಿಗೆ", "ಅಮ್ಮನಿಗೆ ನಾಳೆ checkup", "Amma"],
  ["Ravi", "ಬಿಂದು", "ಬಿಂದು ನಾಳೆ ಬರ್ತಾಳೆ", "Bindu"],
  ["Ravi", "ಸಿದ್ದು", "ಸಿದ್ದು ನಾಳೆ ಬರ್ತಾನೆ", "Siddu"],
  ["Ravi", "ಅರ್ಜುನ", "ಅರ್ಜುನ ನಾಳೆ ಬರ್ತಾನೆ", "Arjuna"],
];

describe("Kannada names, in bulk", () => {
  it("keeps every correct name, whatever ending the sentence put on it", () => {
    const bad = RIGHT.filter(([name, own]) => settleName(name, own, `${own} ನಾಳೆ ಬರ್ತಾರೆ`) !== name).map(([name, own]) => `${name} + ${own} = ${settleName(name, own, `${own} ನಾಳೆ ಬರ್ತಾರೆ`)}`);
    expect(bad).toEqual([]);
  });

  it("rewrites a wrong name to what the letters say, without the ending", () => {
    const bad = WRONG.filter(([name, own, memo, want]) => settleName(name, own, memo) !== want).map(([name, own, memo]) => `${name} + ${own} = ${settleName(name, own, memo)}`);
    expect(bad).toEqual([]);
  });

  it("keeps a name typed in Latin letters with a Kannada ending", () => {
    expect(settleName("Thatha", "tatange", "tatange hushar illa")).toBe("Thatha");
    expect(settleName("Atte", "atthege", "atthege call maadbeku")).toBe("Atte");
    expect(settleName("Tanush", "tanushge", "tanushge interview ide")).toBe("Tanush");
  });

  it("tells people apart and knows one person's spellings", () => {
    for (const [a, b] of [["Dadi", "Daddy"], ["Nani", "Nanny"], ["Papa", "Baba"], ["Amma", "Anna"], ["Ajji", "Ajja"]]) expect(sameName(a, b), `${a}/${b}`).toBe(false);
    for (const [a, b] of [["Lakshmi", "Laxmi"], ["Sowmya", "Saumya"], ["Gowri", "Gauri"], ["Amrutha", "Amrita"], ["Thatha", "Tata"], ["Chikkamma", "Chikamma"], ["Paatti", "Patti"]]) expect(sameName(a, b), `${a}/${b}`).toBe(true);
  });

  it("still does not judge other scripts", () => {
    expect(fitsScript("Anything", "பாட்டி")).toBe(true);
  });
});
