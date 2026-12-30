import {
  Entry,
  ExerciseEntry,
  Equipment,
  MuscleIntensity,
  SET_FIELDS,
  SetField,
  SetValues,
} from './models';

/** `1h 2min 3s`; `—` when unknown. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [h && `${h}h`, m && `${m}min`, s && `${s}s`].filter(Boolean);
  return parts.length ? parts.join(' ') : '0s';
}

/** Metres under 1 km, else km with up to two decimals. */
export function formatDistance(meters: number | null | undefined): string {
  if (meters == null) return '—';
  if (meters >= 1000) return `${Number((meters / 1000).toFixed(2))}km`;
  return `${meters}m`;
}

/** Elapsed time on a clock: `04:05`, or `1:04:05` past an hour. */
export function formatClock(seconds: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Volume: `850 kg`, `12.4 t`, `1.2 Mt`. */
export function formatVolume(kg: number): string {
  if (kg >= 1_000_000) return `${(kg / 1_000_000).toFixed(1)} Mt`;
  if (kg >= 1000) return `${(kg / 1000).toFixed(1)} t`;
  return `${Math.round(kg)} kg`;
}

/**
 * The parts of a set, in display order, each a translation-free string
 * except the labels passed in (`reps`, `difficulty`): `12 reps @ 40 kg`, `1min 30s`…
 */
export function setParts(set: SetValues, labels: { reps: string; difficulty: string }): string[] {
  const parts: string[] = [];
  if (set.reps)
    parts.push(`${set.reps} ${labels.reps}${set.weight_kg ? ` @ ${set.weight_kg} kg` : ''}`);
  else if (set.weight_kg) parts.push(`${set.weight_kg} kg`);
  if (set.duration_s) parts.push(formatDuration(set.duration_s));
  if (set.speed_kmh) parts.push(`${set.speed_kmh} km/h`);
  if (set.difficulty) parts.push(`${labels.difficulty} ${set.difficulty}`);
  if (set.distance_m) parts.push(formatDistance(set.distance_m));
  return parts;
}

/**
 * An exercise's sets on one line. `same`: every set is identical, `parts` is
 * then that set (`8 ×` is the caller's). Otherwise each field reads
 * `first → last` (or `min–max` when they start and end on the same value).
 */
export interface SetSummary {
  count: number;
  same: boolean;
  parts: string[];
}

export function summarizeSets(
  sets: SetValues[],
  labels: { reps: string; difficulty: string },
): SetSummary {
  const same = sets.every((s) => SET_FIELDS.every((f) => (s[f] || null) === (sets[0][f] || null)));
  if (same)
    return { count: sets.length, same, parts: sets.length ? setParts(sets[0], labels) : [] };
  const range = (field: SetField, fmt: (v: number) => string = String): string | null => {
    const values = sets.map((s) => s[field]).filter((v): v is number => !!v);
    if (!values.length) return null;
    const first = values[0];
    const last = values[values.length - 1];
    if (values.every((v) => v === first)) return fmt(first);
    if (first !== last) return `${fmt(first)} → ${fmt(last)}`;
    return `${fmt(Math.min(...values))}–${fmt(Math.max(...values))}`;
  };
  const reps = range('reps');
  const weight = range('weight_kg');
  const duration = range('duration_s', formatDuration);
  const speed = range('speed_kmh');
  const difficulty = range('difficulty');
  const distance = range('distance_m', formatDistance);
  const parts = [
    reps ? `${reps} ${labels.reps}${weight ? ` @ ${weight} kg` : ''}` : weight && `${weight} kg`,
    duration,
    speed && `${speed} km/h`,
    difficulty && `${labels.difficulty} ${difficulty}`,
    distance,
  ].filter((p): p is string => !!p);
  return { count: sets.length, same, parts };
}

/** reps × weight over the sets with both and a positive weight (as the dashboard counts it). */
export function setsVolume(sets: SetValues[]): number {
  return sets.reduce(
    (sum, s) => sum + (s.reps && s.weight_kg && s.weight_kg > 0 ? s.reps * s.weight_kg : 0),
    0,
  );
}

/** A workout card's header: exercises (circuit members included), sets and volume. */
export function entryTotals(entries: Entry[]): {
  exercises: number;
  sets: number;
  volume: string | null;
} {
  const exercises = flatExercises(entries);
  const volume = exercises.reduce((sum, ex) => sum + setsVolume(ex.sets), 0);
  return {
    exercises: exercises.length,
    sets: exercises.reduce((sum, ex) => sum + ex.sets.length, 0),
    volume: volume ? formatVolume(volume) : null,
  };
}

/** Every exercise of a list of entries, circuit members included. */
export function flatExercises(entries: Entry[]): ExerciseEntry[] {
  return entries.flatMap((e) => (e.type === 'circuit' ? e.exercises : [e]));
}

/**
 * A workout's one-line summary: each top-level exercise or circuit (`name`
 * null for an unnamed circuit), `hit` when it is or contains `exerciseId`.
 */
export function entryNames(
  entries: Entry[],
  exerciseId: number | null,
): { name: string | null; hit: boolean }[] {
  return entries.map((e) =>
    e.type === 'circuit'
      ? { name: e.name, hit: e.exercises.some((x) => x.exercise_id === exerciseId) }
      : { name: e.exercise.name, hit: e.exercise_id === exerciseId },
  );
}

/** Summed muscle intensities, capped at 3, strongest first. */
export function aggregateMuscles(exercises: ExerciseEntry[]): MuscleIntensity[] {
  const totals = new Map<string, number>();
  for (const ex of exercises)
    for (const m of ex.exercise.muscles)
      totals.set(m.name, (totals.get(m.name) ?? 0) + m.intensity);
  return [...totals]
    .map(([name, sum]) => ({ name, intensity: Math.min(sum, 3) }))
    .sort((a, b) => b.intensity - a.intensity || a.name.localeCompare(b.name));
}

export function aggregateEquipments(exercises: ExerciseEntry[]): Equipment[] {
  return exercisesEquipments(exercises.map((ex) => ex.exercise));
}

/** Every equipment of a list of exercises, once each, by name. */
export function exercisesEquipments(exercises: { equipments: Equipment[] }[]): Equipment[] {
  const seen = new Map<number, Equipment>();
  for (const ex of exercises) for (const eq of ex.equipments) seen.set(eq.id, eq);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The equipment ticked on an entry, as one line, with its settings' values
 * (`Machine (Seat 4 · Grip wide) + Bench`); '' when none.
 */
export function equipmentLabel(
  equipments: { id?: number; name: string; settings?: { id: number; name: string }[] }[],
  values: { setting_id: number; value: string | number }[] = [],
): string {
  const byId = new Map(values.map((v) => [v.setting_id, v.value]));
  return equipments
    .map((eq) => {
      const parts = (eq.settings ?? [])
        .filter((setting) => byId.has(setting.id))
        .map((setting) => `${setting.name} ${byId.get(setting.id)}`);
      return parts.length ? `${eq.name} (${parts.join(' · ')})` : eq.name;
    })
    .join(' + ');
}

/** Fields shown by default: reps + weight for strength, duration + distance for cardio. */
export function defaultFields(type: 'strength' | 'cardio' | null | undefined): SetField[] {
  return type === 'cardio' ? ['duration_s', 'distance_m'] : ['reps', 'weight_kg'];
}

/** `YYYY-MM-DD` of a local date (not toISOString, which is UTC). */
export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Every word of `query` appears in the template's name, circuit names or exercise names. */
export function matchesTemplate(
  template: { name: string; exercises: Entry[] },
  query: string,
): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const names = template.exercises.flatMap((e) =>
    e.type === 'exercise'
      ? [e.exercise.name]
      : [e.name ?? '', ...e.exercises.map((x) => x.exercise.name)],
  );
  const haystack = [template.name, ...names].join(' ').toLowerCase();
  return words.every((w) => haystack.includes(w));
}

/** Every word of `query` appears in the exercise's name or muscles. */
export function matchesExercise(
  exercise: { name: string; muscles: MuscleIntensity[] },
  query: string,
): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const haystack = [exercise.name, ...exercise.muscles.map((m) => m.name)].join(' ').toLowerCase();
  return words.every((w) => haystack.includes(w));
}

/**
 * The exercise can be done with the equipment `available`: it has one of them,
 * or needs none. Nothing available = no filter.
 */
export function matchesEquipment(
  exercise: { equipments: Equipment[] },
  available: Equipment[],
): boolean {
  if (!available.length || !exercise.equipments.length) return true;
  return exercise.equipments.some((eq) => available.some((a) => a.id === eq.id));
}
