const HOUR_MS = 60 * 60 * 1000;

export function utcHourStart(timestamp = Date.now()): number {
  return Math.floor(timestamp / HOUR_MS) * HOUR_MS;
}

export function nextUtcHour(timestamp = Date.now()): number {
  return utcHourStart(timestamp) + HOUR_MS;
}

export function secondsUntilHourEnds(timestamp = Date.now()): number {
  const end = utcHourStart(timestamp) + HOUR_MS;
  return Math.max(1, Math.ceil((end - timestamp) / 1000));
}

export { HOUR_MS };
