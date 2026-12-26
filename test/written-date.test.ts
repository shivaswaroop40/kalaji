import { describe, expect, it } from "vitest";
import { writtenDate } from "../src/time";

// Saturday 26 December 2026, noon in Stockholm.
const NOW = Date.parse("2026-12-26T12:00:00+01:00");
const TZ = "Asia/Kolkata";

describe("a date written out in full", () => {
  it("is kept as written, whatever weekday stands beside it", () => {
    expect(writtenDate("2027-02-14", "the function is on Sunday, 14 February 2027", NOW, TZ)).toBe("2027-02-14");
    expect(writtenDate("2027-01-08", "her review is on 08 Jan 2027, a Friday", NOW, TZ)).toBe("2027-01-08");
    expect(writtenDate("2027-01-08", "her review is on January 8th", NOW, TZ)).toBe("2027-01-08");
    expect(writtenDate("2027-01-08", "Date: 08/01/2027", NOW, TZ)).toBe("2027-01-08");
    expect(writtenDate("2027-01-08", "Date: 2027-01-08", NOW, TZ)).toBe("2027-01-08");
  });
  it("is not claimed when the memo only names a weekday, or writes another date", () => {
    expect(writtenDate("2027-01-01", "Ajji has her checkup on Friday", NOW, TZ)).toBeNull();
    expect(writtenDate("2027-01-08", "Date : 18 Jan 2027", NOW, TZ)).toBeNull();
    expect(writtenDate("2027-01-08", "Date : 08 Feb 2027", NOW, TZ)).toBeNull();
    expect(writtenDate("", "Date : 08 Jan 2027", NOW, TZ)).toBeNull();
  });
  it("is dropped when it is already past or more than a year away", () => {
    expect(writtenDate("2026-12-20", "the function was on 20 December 2026", NOW, TZ)).toBe("");
    expect(writtenDate("2028-06-01", "valid until 1 June 2028", NOW, TZ)).toBe("");
  });
});
