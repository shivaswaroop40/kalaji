import { describe, expect, it } from "vitest";
import { looksLikePhone, waDigits } from "../src/phone";

const india = "Asia/Kolkata";

describe("a number for a WhatsApp link", () => {
  it("keeps an international number, whatever the spacing", () => {
    expect(waDigits("+91 98765 43210", india)).toBe("919876543210");
    expect(waDigits("+46 (70) 123-45 67", india)).toBe("46701234567");
    expect(waDigits("0091 98765 43210", india)).toBe("919876543210");
    expect(waDigits("919876543210", "Europe/Stockholm")).toBe("919876543210");
  });
  it("adds 91 to a ten-digit Indian mobile number only when their people are on India time", () => {
    expect(waDigits("98765 43210", india)).toBe("919876543210");
    expect(waDigits("098765 43210", india)).toBe("919876543210");
    expect(waDigits("98765 43210", "Europe/Stockholm")).toBeNull();
  });
  it("refuses what it cannot be sure of", () => {
    expect(waDigits("12345", india)).toBeNull();
    expect(waDigits("22334 45566", india)).toBeNull(); // ten digits, not a mobile number
    expect(waDigits("+0 123 456 789", india)).toBeNull();
    expect(waDigits("+91 98765 43210 98765 4", india)).toBeNull();
    expect(waDigits("call amma", india)).toBeNull();
  });
  it("drops the trunk zero written in brackets, and reads a bracketed country code", () => {
    expect(waDigits("+46 (0)70-123 45 67", "Asia/Kolkata")).toBe("46701234567");
    expect(waDigits("+44 (0) 20 7946 0958", "Asia/Kolkata")).toBe("442079460958");
    expect(waDigits("(+46) 70 123 45 67", "Asia/Kolkata")).toBe("46701234567");
    expect(looksLikePhone("(+46) 70 123 45 67")).toBe(true);
    expect(looksLikePhone("(415) 555-2671")).toBe(true);
  });

  it("tells a number from a sentence", () => {
    expect(looksLikePhone("+91 98765 43210")).toBe(true);
    expect(looksLikePhone("98765-43210")).toBe(true);
    expect(looksLikePhone("Amma has a checkup on 25")).toBe(false);
    expect(looksLikePhone("12345")).toBe(true); // too short to use, but still an attempt at a number
    expect(looksLikePhone("ok")).toBe(false);
  });
});
