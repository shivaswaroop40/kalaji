import { describe, expect, it } from "vitest";
import { planCheckins, secondsUntil, zonedToUtc } from "../src/time";
import { sameKin } from "../src/names";

const zones = { home: "Europe/Stockholm", theirs: "Asia/Kolkata" };
const MIN = 60_000;
// A Thursday afternoon in Stockholm: 15:36 there, 20:06 in India.
const now = zonedToUtc(2026, 12, 24, 15, 36, "Europe/Stockholm") + 30_000;

describe("the moment they asked for", () => {
  it("'in 10 seconds' comes in ten seconds, not at the next free half hour", () => {
    const plan = planCheckins({ now, eventDate: "2026-12-24", relation: "family", once: false, callPlanAt: null, zones, remindAt: now + 10_000 });
    expect(plan[0].dueAt - now).toBe(10_000);
    expect(plan[0].label).toBe("the day itself");
    // The plan's own check-in for today is not sent as well.
    expect(plan.filter((c) => c.dueAt < now + 60 * MIN).length).toBe(1);
    expect(plan.some((c) => c.label === "the day after")).toBe(true);
  });
  it("'in ten minutes', with no day, stands in for the next call", () => {
    const plan = planCheckins({ now, eventDate: null, relation: "friend", once: false, callPlanAt: null, zones, remindAt: now + 10 * MIN });
    expect(plan).toEqual([{ dueAt: now + 10 * MIN, label: "next call" }]);
  });
  it("an event on Thursday and 'remind me in ten minutes' gives both", () => {
    const plan = planCheckins({ now, eventDate: "2026-12-31", relation: "friend", once: false, callPlanAt: null, zones, remindAt: now + 10 * MIN });
    expect(plan[0]).toEqual({ dueAt: now + 10 * MIN, label: "next call" });
    expect(plan.some((c) => c.label === "the day itself")).toBe(true);
  });
  it("a clock time a minute away is kept", () => {
    const at = zonedToUtc(2026, 12, 24, 15, 37, "Europe/Stockholm");
    const dated = planCheckins({ now, eventDate: "2026-12-24", relation: "family", once: false, callPlanAt: at, zones });
    expect(dated[0].dueAt - now).toBeLessThanOrEqual(30_000);
    const undated = planCheckins({ now, eventDate: null, relation: "family", once: false, callPlanAt: at, zones });
    expect(undated[0].dueAt).toBe(at);
  });
  it("without being asked, nothing comes sooner than before", () => {
    const plan = planCheckins({ now, eventDate: "2026-12-24", relation: "family", once: false, callPlanAt: null, zones });
    for (const c of plan) expect(c.dueAt - now).toBeGreaterThanOrEqual(30 * MIN);
  });
});

describe("a clock time, read as the next time it comes round", () => {
  it("3:37 said at 15:36 is a minute away", () => {
    expect(secondsUntil(3, 37, now, "Europe/Stockholm")).toBe(30);
    expect(secondsUntil(15, 37, now, "Europe/Stockholm")).toBe(30);
  });
  it("the minute on the clock now is now", () => {
    expect(secondsUntil(3, 36, now, "Europe/Stockholm")).toBe(10);
  });
  it("6 is this evening, and 6 in the morning is tomorrow", () => {
    expect(secondsUntil(6, 0, now, "Europe/Stockholm")).toBe(2 * 3600 + 23 * 60 + 30);
    expect(secondsUntil(6, 0, now, "Europe/Stockholm", true)).toBe(14 * 3600 + 23 * 60 + 30);
  });
  it("an hour already gone today is tomorrow", () => {
    expect(secondsUntil(14, 0, now, "Europe/Stockholm")).toBe(22 * 3600 + 23 * 60 + 30);
  });
});

describe("one relative under two words", () => {
  it("mom is Amma, dad is Appa", () => {
    expect(sameKin("Amma", "mom")).toBe(true);
    expect(sameKin("Amma", "my mother")).toBe(true);
    expect(sameKin("Appa", "Dad")).toBe(true);
  });
  it("a mother is not a father, and grandparents are not guessed", () => {
    expect(sameKin("Amma", "dad")).toBe(false);
    expect(sameKin("Ajji", "grandma")).toBe(false);
    expect(sameKin("Ammamma", "mom")).toBe(false);
  });
});
