import { HaccpSchedule } from "./types";

/** Days back for late cleanings and the register (Nettoyage) and for the home summary. */
export const WINDOW_DAYS = 7;

export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Tasks of the last WINDOW_DAYS days up to today: enough for late cleanings and the register. */
export function cleaningWindow(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today);
  from.setDate(today.getDate() - WINDOW_DAYS);
  return { from: localDay(from), to: localDay(today) };
}

export function isDue(row: HaccpSchedule): boolean {
  if (row.status !== "planned" || !row.starts_at) return false;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const startsAt = new Date(row.starts_at);
  return !Number.isNaN(startsAt.getTime()) && startsAt <= endOfToday;
}

/** Due before today: late. */
export function isLate(row: HaccpSchedule): boolean {
  if (!isDue(row)) return false;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return new Date(row.starts_at) < startOfToday;
}
