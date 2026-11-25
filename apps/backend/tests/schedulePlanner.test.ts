import { describe, expect, it } from "vitest";
import { planScheduleSlots } from "../src/services/schedulePlanner";
import { HOUR_MS } from "../src/utils/time";

describe("planScheduleSlots", () => {
  it("spaces recipients by the configured delay and keeps order", () => {
    const start = new Date("2026-11-24T10:00:00.000Z");
    const slots = planScheduleSlots({
      count: 3,
      startTime: start,
      delayMs: 2000,
      hourlyLimit: 200,
    });

    expect(slots.map((slot) => slot.toISOString())).toEqual([
      "2026-11-24T10:00:00.000Z",
      "2026-11-24T10:00:02.000Z",
      "2026-11-24T10:00:04.000Z",
    ]);
  });

  it("pushes overflow into the next UTC hour instead of dropping recipients", () => {
    const start = new Date("2026-11-24T10:15:00.000Z");
    const slots = planScheduleSlots({
      count: 3,
      startTime: start,
      delayMs: 0,
      hourlyLimit: 2,
    });

    expect(slots[0]?.toISOString()).toBe("2026-11-24T10:15:00.000Z");
    expect(slots[1]?.toISOString()).toBe("2026-11-24T10:15:00.000Z");
    expect(slots[2]?.getTime()).toBe(start.getTime() - (start.getTime() % HOUR_MS) + HOUR_MS);
  });

  it("continues into the following hour when delay crosses the boundary", () => {
    const start = new Date("2026-11-24T10:59:59.000Z");
    const slots = planScheduleSlots({
      count: 2,
      startTime: start,
      delayMs: 2000,
      hourlyLimit: 200,
    });
    expect(slots[1]!.getTime()).toBe(start.getTime() + 2000);
    expect(slots[1]!.toISOString().startsWith("2026-11-24T11:")).toBe(true);
  });
});
