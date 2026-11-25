import { HOUR_MS, utcHourStart } from "../utils/time";

export type SlotPlanInput = {
  count: number;
  startTime: Date;
  delayMs: number;
  hourlyLimit: number;
};

/**
 * Spread recipients across time while respecting the per-sender hourly cap.
 * The worker still enforces the limit atomically in Redis; this plan only
 * preserves recipient order and avoids scheduling an entire burst into one second.
 */
export function planScheduleSlots(input: SlotPlanInput): Date[] {
  if (input.count < 0) {
    throw new Error("count must be non-negative");
  }
  if (input.hourlyLimit < 1) {
    throw new Error("hourlyLimit must be at least 1");
  }

  const delay = Math.max(0, input.delayMs);
  const counts = new Map<number, number>();
  const slots: Date[] = [];
  let cursor = input.startTime.getTime();

  for (let index = 0; index < input.count; index += 1) {
    let window = utcHourStart(cursor);
    while ((counts.get(window) ?? 0) >= input.hourlyLimit) {
      cursor = window + HOUR_MS;
      window = utcHourStart(cursor);
    }
    slots.push(new Date(cursor));
    counts.set(window, (counts.get(window) ?? 0) + 1);
    cursor += delay;
  }

  return slots;
}
