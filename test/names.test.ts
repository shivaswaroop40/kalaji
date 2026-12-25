import { describe, expect, it } from "vitest";
import { fitsScript, romanize, sameName, settleName } from "../src/names";

describe("names from the speaker's own letters", () => {
  it("writes an Indian-script name the usual way", () => {
    expect(romanize("ತನುಷ್")).toBe("Tanush");
    expect(romanize("ಅಮ್ಮ")).toBe("Amma");
    expect(romanize("ಚಿಕ್ಕಮ್ಮ")).toBe("Chikkamma");
    expect(romanize("ಲಕ್ಷ್ಮಿ")).toBe("Lakshmi");
    expect(romanize("ವಿಕ್ರಮ್")).toBe("Vikram");
    expect(romanize("ಕೃಷ್ಣ")).toBe("Krishna");
    expect(romanize("ನರಸಿಂಹ")).toBe("Narasimha");
    expect(romanize("दादी")).toBe("Dadi");
    expect(romanize("राम")).toBe("Ram");
    expect(romanize("बड़ी")).toBe("Badi");
    expect(romanize("ज़ोया")).toBe("Zoya");
    expect(romanize("రోహన్")).toBe("Rohan");
    expect(romanize("பாட்டி")).toBe("Patti");
    expect(romanize("ಅಂಜಲಿ")).toBe("Anjali");
    expect(romanize("ৰাহুল")).toBe("Rahul");
    expect(romanize("രാഹുൽ")).toBe("Rahul");
  });

  it("accepts the usual spellings of Kannada kinship words, with or without an ending", () => {
    expect(fitsScript("Amma", "ಅಮ್ಮಂಗೆ")).toBe(true);
    expect(fitsScript("Amma", "ಅಮ್ಮನಿಗೆ")).toBe(true);
    expect(fitsScript("Thatha", "ತಾತನು")).toBe(true);
    expect(fitsScript("Ajji", "ಅಜ್ಜಿದು")).toBe(true);
    expect(fitsScript("Chikkamma", "ಚಿಕ್ಕಮ್ಮ")).toBe(true);
    expect(fitsScript("Doddamma", "ದೊಡ್ಡಮ್ಮ")).toBe(true);
    expect(fitsScript("Atte", "ಅತ್ತೆಗೆ")).toBe(true);
    expect(fitsScript("Athe", "ಅತ್ತೆ")).toBe(true);
    expect(fitsScript("Amma", "ನಮ್ಮಮ್ಮ")).toBe(true);
    expect(fitsScript("Rohan", "Rohan")).toBe(true);
  });

  it("accepts names that English spelling writes its own way", () => {
    expect(fitsScript("Aunty", "ಆಂಟಿ")).toBe(true);
    expect(fitsScript("Uncle", "ಅಂಕಲ್")).toBe(true);
    expect(fitsScript("Mummy", "ಮಮ್ಮಿ")).toBe(true);
    expect(fitsScript("Daddy", "ಡ್ಯಾಡಿ")).toBe(true);
    expect(fitsScript("John", "ಜಾನ್")).toBe(true);
    expect(fitsScript("Krishna", "ಕೃಷ್ಣ")).toBe(true);
    expect(fitsScript("Narasimha", "ನರಸಿಂಹ")).toBe(true);
    expect(fitsScript("Gowri", "ಗೌರಿ")).toBe(true);
    expect(fitsScript("Sowmya", "ಸೌಮ್ಯ")).toBe(true);
    expect(fitsScript("Rishi", "ರಿಷಿ")).toBe(true);
    expect(fitsScript("Lakshmi Aunty", "ಲಕ್ಷ್ಮಿ")).toBe(true);
    expect(fitsScript("Vijay", "ವಿಜಯ")).toBe(true);
  });

  it("rejects a Kannada name the letters do not spell", () => {
    expect(fitsScript("Tunu", "ತನುಷ್")).toBe(false);
    expect(fitsScript("Tinesh", "ತನುಷ್")).toBe(false);
    expect(fitsScript("Ajja", "ಅಜ್ಜಿದು")).toBe(false);
    expect(fitsScript("Anna", "ಅಮ್ಮ")).toBe(false);
    expect(fitsScript("Tanush", "ತನುಷ್")).toBe(true);
  });

  it("does not judge other scripts at all", () => {
    expect(fitsScript("Paatti", "பாட்டி")).toBe(true);
    expect(fitsScript("Suresh", "சுரேஷுக்கு")).toBe(true);
    expect(fitsScript("Dadi", "दादी को")).toBe(true);
    expect(fitsScript("Baba", "बाबा")).toBe(true);
  });

  it("rewrites a wrong Kannada name from the memo and leaves a right one alone", () => {
    const memo = "ನನ್ನ friend ತನುಷ್ ಒಂದು ಮದುವೆ fix ಆಯ್ತು. ತನುಷ್‌ಗೆ ನಾಳೆ call ಮಾಡ್ತೀನಿ";
    expect(settleName("Tunu", "ತನುಷ್", memo)).toBe("Tanush");
    expect(settleName("Tinesh", "ತನುಷ್‌ಗೆ", memo)).toBe("Tanush");
    expect(settleName("Tinesh", "ತನುಷ್‌ಗೆ", "ತನುಷ್‌ಗೆ ನಾಳೆ interview ಇದೆ")).toBe("Tanush");
    expect(settleName("Akka", "ಅಮ್ಮನಿಗೆ", "ಅಮ್ಮನಿಗೆ ನಾಳೆ checkup ಇದೆ")).toBe("Amma");
    expect(settleName("Tanush", "ತನುಷ್", memo)).toBe("Tanush");
    expect(settleName("Thatha", "ತಾತನು", "ತಾತನು ಹುಷಾರಾಗಿದ್ದಾರೆ")).toBe("Thatha");
    expect(settleName("Amma", "ಅಮ್ಮಂಗೆ", "ಅಮ್ಮಂಗೆ call ಮಾಡಿದ್ದೆ")).toBe("Amma");
    expect(settleName("Aunty", "ಆಂಟಿ", "ಆಂಟಿ ಚೆನ್ನಾಗಿದ್ದಾರೆ")).toBe("Aunty");
    expect(settleName("Krishna", "ಕೃಷ್ಣನಿಗೆ", "ಕೃಷ್ಣನಿಗೆ ನಾಳೆ interview")).toBe("Krishna");
    expect(settleName("Bindu", "ಬಿಂದು", "ಬಿಂದು ನಾಳೆ ಬರ್ತಾಳೆ")).toBe("Bindu");
  });

  it("keeps the speaker's own Latin spelling", () => {
    expect(settleName("Rohen", "Rohanಗೆ", "Rohanಗೆ interview ಇದೆ")).toBe("Rohan");
    expect(settleName("Rohen", "Rohan's", "Rohan's interview is on Monday")).toBe("Rohan");
    expect(settleName("Bank", "", "call the bank")).toBe("Bank");
    expect(settleName("Lakeview Travels", "Lakeview Travels ge", "naale Lakeview Travels ge email kalisbeku")).toBe("Lakeview Travels");
  });

  it("never rewrites a name in a script it cannot judge", () => {
    expect(settleName("Baba", "बाबा", "बाबा से बात हुई, उनका ऑपरेशन सोमवार को है")).toBe("Baba");
    expect(settleName("Kaka", "काका", "काका का फ़ोन आया")).toBe("Kaka");
    expect(settleName("Badi Mummy", "बड़ी मम्मी", "बड़ी मम्मी का कल operation है")).toBe("Badi Mummy");
    expect(settleName("Zoya", "ज़ोया", "ज़ोया का interview है")).toBe("Zoya");
    expect(settleName("Suresh", "சுரேஷுக்கு", "சுரேஷுக்கு நாளைக்கு interview இருக்கு")).toBe("Suresh");
    expect(settleName("Priya", "பிரியா", "பிரியா நல்லா இருக்கா")).toBe("Priya");
    expect(settleName("Lakshmi", "லட்சுமி", "லட்சுமி வந்தா")).toBe("Lakshmi");
    expect(settleName("Rahul", "ৰাহুলৰ", "ৰাহুলৰ কাইলৈ interview আছে")).toBe("Rahul");
    expect(settleName("Rahul", "രാഹുൽ", "രാഹുൽ നാളെ വരും")).toBe("Rahul");
    expect(settleName("Ammi", "امی", "امی کا کل appointment ہے")).toBe("Ammi");
  });

  it("knows two spellings of one name, and keeps different people apart", () => {
    expect(sameName("Tanush", "Tanus")).toBe(true);
    expect(sameName("Paatti", "Patti")).toBe(true);
    expect(sameName("Thatha", "Tata")).toBe(true);
    expect(sameName("Ajji", "Ajja")).toBe(false);
    expect(sameName("Amma", "Anna")).toBe(false);
    expect(sameName("Papa", "Baba")).toBe(false);
    expect(sameName("Thatha", "Dada")).toBe(false);
    expect(sameName("Kaka", "Gaga")).toBe(false);
  });
});
