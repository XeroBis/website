// Dashboard layout helpers: ranges, calendar grid, chart scales. The numbers
// themselves come from `GET /api/workout/stats`.

import { equipmentLabel, isoDate, parseDate } from './format';
import { MuscleIntensity, NameCount, Stats } from './models';

export type Preset = '1m' | '3m' | '6m' | '1y' | 'all';
export const PRESETS: Preset[] = ['1m', '3m', '6m', '1y', 'all'];

/** Whole calendar months ending with the current one; `all` = no bounds. */
export function presetRange(preset: Preset, today = new Date()): { from: string; to: string } {
  if (preset === 'all') return { from: '', to: '' };
  const months = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 }[preset];
  const from = new Date(today.getFullYear(), today.getMonth() - (months - 1), 1);
  const to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return { from: isoDate(from), to: isoDate(to) };
}

export interface CalendarDay {
  date: string;
  day: number;
  inMonth: boolean;
  inRange: boolean;
  workoutIds: number[];
}

export interface CalendarMonth {
  year: number;
  month: number; // 0-11
  weeks: CalendarDay[][];
}

/** One grid per month of the range, Monday first, padded with the neighbours' days. */
export function calendar(stats: Stats): CalendarMonth[] {
  if (!stats.date_from || !stats.date_to) return [];
  const from = parseDate(stats.date_from);
  const to = parseDate(stats.date_to);
  const ids = new Map(stats.days.map((d) => [d.date, d.workout_ids]));
  const months: CalendarMonth[] = [];
  for (
    let m = new Date(from.getFullYear(), from.getMonth(), 1);
    m <= to;
    m.setMonth(m.getMonth() + 1)
  ) {
    const year = m.getFullYear();
    const month = m.getMonth();
    const offset = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0
    const days: CalendarDay[] = [];
    const count = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7) * 7;
    for (let i = 0; i < count; i++) {
      const d = new Date(year, month, 1 - offset + i);
      const date = isoDate(d);
      days.push({
        date,
        day: d.getDate(),
        inMonth: d.getMonth() === month,
        inRange: d >= from && d <= to,
        workoutIds: ids.get(date) ?? [],
      });
    }
    const weeks: CalendarDay[][] = [];
    for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
    months.push({ year, month, weeks });
  }
  return months;
}

/** A "nice" axis maximum (1, 2, 2.5, 5 × 10ⁿ) at or above `value`. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * step >= value) return f * step;
  return 10 * step;
}

/** Muscle totals scaled to 1–3 against the most worked one, for the body map. */
export function muscleShades(stats: Stats): {
  muscles: MuscleIntensity[];
  exercises: Record<string, NameCount[]>;
} {
  const max = Math.max(0, ...stats.muscles.map((m) => m.total));
  return {
    muscles: stats.muscles.map((m) => ({
      name: m.name,
      intensity: Math.max(1, Math.round((m.total / max) * 3)),
    })),
    exercises: Object.fromEntries(stats.muscles.map((m) => [m.name, m.exercises])),
  };
}

type ProgressionLine = Stats['progression'][number];

// Progression chart geometry (SVG units).
const P = { left: 44, step: 44, top: 12, height: 150, right: 24 };
/** Colours for equipment combinations; more, and those with none ticked, are neutral. */
const SLOTS = 4;

/**
 * One exercise's progression lines (one per equipment combination) on a
 * shared date axis. A single line keeps max weight + estimated 1RM (series 1
 * and 2); with several, each line has its own colour and shows its 1RM only
 * when focused, the others fading.
 */
export function progressionChart(lines: ProgressionLine[], focus: number | null) {
  const single = lines.length === 1;
  const dates = [...new Set(lines.flatMap((l) => l.points.map((p) => p.date)))].sort();
  const column = new Map(dates.map((d, i) => [d, i]));
  const max = niceMax(Math.max(1, ...lines.flatMap((l) => l.points.map((p) => p.est_1rm_kg))));
  const x = (i: number) => P.left + P.step / 2 + i * P.step;
  const y = (v: number) => P.top + P.height - (v / max) * P.height;
  let next = 1;
  const series = lines.map((line, i) => {
    const slot = single ? '1' : line.equipments.length && next <= SLOTS ? `c${next++}` : 'none';
    const dots = line.points.map((p) => ({
      x: x(column.get(p.date)!),
      yWeight: y(p.max_weight_kg),
      y1rm: y(p.est_1rm_kg),
    }));
    const path = (key: 'yWeight' | 'y1rm') =>
      dots.map((d, j) => `${j ? 'L' : 'M'}${d.x},${d[key]}`).join(' ');
    return {
      key: line.equipments.map((eq) => eq.id).join('-') || 'none',
      label: equipmentLabel(line.equipments),
      slot,
      oneRmSlot: single ? '2' : slot,
      faded: focus !== null && focus !== i,
      weightPath: path('yWeight'),
      oneRmPath: single || focus === i ? path('y1rm') : null,
      dots,
    };
  });
  const every = Math.max(1, Math.ceil(dates.length / 7));
  return {
    series,
    points: dates.map((date, i) => ({
      date,
      x: x(i),
      label: i % every === 0 || i === dates.length - 1,
      values: lines.flatMap((line, j) => {
        const p = line.points.find((q) => q.date === date);
        return p
          ? [{ ...p, key: series[j].key, slot: series[j].slot, label: series[j].label }]
          : [];
      }),
    })),
    width: Math.max(320, P.left + P.step * Math.max(dates.length, 6) + P.right),
    height: P.top + P.height + 28,
    baseline: P.top + P.height,
    ticks: [0, 0.25, 0.5, 0.75, 1].map((f) => ({ value: max * f, y: y(max * f) })),
  };
}
