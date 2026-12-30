/** Today in the reader's time zone, as the API writes dates (`2026-12-30`). */
export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Earliest day a date field takes (its `min`). */
export const FIRST_DAY = '1900-01-01';

/**
 * A date field's value once it is a full date, else null. While a year is
 * being typed the field already reports 0002, 0020… (and nothing when a part
 * is cleared): those aren't answers.
 */
export function typedDay(value: string): string | null {
  return value >= FIRST_DAY && value <= today() ? value : null;
}
