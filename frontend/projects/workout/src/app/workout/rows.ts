// The entries editor's model: editable rows built from / turned into entries.

import { defaultFields, formatVolume, setsVolume } from './format';
import {
  Entry,
  EntryInput,
  Exercise,
  ExerciseEntry,
  MemberInput,
  SET_FIELDS,
  SavedCircuit,
  SetField,
  SetValues,
  SettingValue,
  SettingValueInput,
} from './models';

let nextKey = 1;

export interface ExerciseRow {
  kind: 'exercise';
  key: number;
  exercise: Exercise | null;
  sets: SetValues[];
  /** Columns shown in the sets table, in `SET_FIELDS` order. */
  fields: SetField[];
  /** Equipment ticked, among the exercise's. */
  equipmentIds: number[];
  /** Setting id -> value, for the ticked equipment's settings. */
  settingValues: Record<number, SettingValue>;
}

export interface CircuitRow {
  kind: 'circuit';
  key: number;
  name: string;
  duration_minutes: number | null;
  rounds: number | null;
  rows: ExerciseRow[];
}

export type Row = ExerciseRow | CircuitRow;

export function blankExercise(): ExerciseRow {
  return {
    kind: 'exercise',
    key: nextKey++,
    exercise: null,
    sets: [{}],
    fields: defaultFields(null),
    equipmentIds: [],
    settingValues: {},
  };
}

/** The type's default columns, plus any field a set already has. */
export function initialFields(type: Exercise['type'] | null, sets: SetValues[]): SetField[] {
  const defaults = defaultFields(type);
  return SET_FIELDS.filter((f) => defaults.includes(f) || sets.some((s) => s[f] != null));
}

/** Shows or hides a column; hiding it clears that field from every set. */
export function toggleField(row: ExerciseRow, field: SetField): void {
  if (row.fields.includes(field)) {
    row.fields = row.fields.filter((f) => f !== field);
    for (const set of row.sets) delete set[field];
  } else {
    row.fields = SET_FIELDS.filter((f) => f === field || row.fields.includes(f));
  }
}

export function blankCircuit(): CircuitRow {
  return {
    kind: 'circuit',
    key: nextKey++,
    name: '',
    duration_minutes: null,
    rounds: null,
    rows: [blankExercise()],
  };
}

/** A set's values only (no id), for editing. */
export function setValues(set: SetValues): SetValues {
  const out: SetValues = {};
  for (const f of SET_FIELDS) if (set[f] != null) out[f] = set[f];
  return out;
}

function exerciseRow(e: ExerciseEntry): ExerciseRow {
  const sets = e.sets.length ? e.sets.map(setValues) : [{}];
  return {
    kind: 'exercise',
    key: nextKey++,
    exercise: e.exercise,
    sets,
    fields: initialFields(e.exercise.type, sets),
    equipmentIds: e.equipments.map((eq) => eq.id),
    settingValues: Object.fromEntries(e.setting_values.map((v) => [v.setting_id, v.value])),
  };
}

export function circuitRow(c: {
  name: string | null;
  duration_minutes: number | null;
  rounds: number | null;
  exercises: ExerciseEntry[];
}): CircuitRow {
  return {
    kind: 'circuit',
    key: nextKey++,
    name: c.name ?? '',
    duration_minutes: c.duration_minutes,
    rounds: c.rounds,
    rows: c.exercises.map(exerciseRow),
  };
}

export function rowsFromEntries(entries: Entry[]): Row[] {
  return entries.map((e) => (e.type === 'circuit' ? circuitRow(e) : exerciseRow(e)));
}

export function rowsFromSavedCircuit(c: SavedCircuit): ExerciseRow[] {
  return c.exercises.map(exerciseRow);
}

/** A translation key and its params, for the first problem found. */
export interface RowError {
  key: string;
  params?: Record<string, number>;
}

function cleanSet(set: SetValues): SetValues {
  const out: SetValues = {};
  for (const f of SET_FIELDS) {
    const v = set[f];
    if (v !== null && v !== undefined && !Number.isNaN(v)) out[f] = v;
  }
  return out;
}

/** Exercise rows (top-level and circuit members) are numbered 1, 2, … in order. */
function members(rows: ExerciseRow[], counter: { n: number }): MemberInput[] | RowError {
  const out: MemberInput[] = [];
  for (const row of rows) {
    counter.n++;
    if (!row.exercise) return { key: 'editor.errPick', params: { n: counter.n } };
    if (!row.sets.length) return { key: 'editor.errSets', params: { n: counter.n } };
    out.push({
      exercise_id: row.exercise.id,
      sets: row.sets.map(cleanSet),
      equipment_ids: row.equipmentIds,
      setting_values: rowSettingValues(row),
    });
  }
  return out;
}

/** The rows as API entries, or the first problem. */
export function toEntries(rows: Row[]): EntryInput[] | RowError {
  if (!rows.length) return { key: 'editor.errEmpty' };
  const counter = { n: 0 };
  const out: EntryInput[] = [];
  for (const row of rows) {
    if (row.kind === 'circuit') {
      if (!row.rows.length) return { key: 'editor.errEmptyCircuit' };
      const m = members(row.rows, counter);
      if (!Array.isArray(m)) return m;
      out.push({
        type: 'circuit',
        name: row.name.trim() || null,
        duration_minutes: row.duration_minutes || null,
        rounds: row.rounds || null,
        exercises: m,
      });
    } else {
      const m = members([row], counter);
      if (!Array.isArray(m)) return m;
      out.push({ type: 'exercise', ...m[0] });
    }
  }
  return out;
}

/** Same for a saved circuit's flat list. */
export function toMembers(rows: ExerciseRow[]): MemberInput[] | RowError {
  if (!rows.length) return { key: 'editor.errEmpty' };
  return members(rows, { n: 0 });
}

/** Every exercise row, circuit members included. */
export function exerciseRows(rows: Row[]): ExerciseRow[] {
  return rows.flatMap((r) => (r.kind === 'circuit' ? r.rows : [r]));
}

/** The editor header's totals: exercises, sets and volume. */
export function rowTotals(rows: Row[]): { exercises: number; sets: number; volume: string | null } {
  const exercises = exerciseRows(rows);
  const volume = exercises.reduce((sum, r) => sum + setsVolume(r.sets), 0);
  return {
    exercises: exercises.length,
    sets: exercises.reduce((sum, r) => sum + r.sets.length, 0),
    volume: volume ? formatVolume(volume) : null,
  };
}

export function isRowError(v: unknown): v is RowError {
  return !Array.isArray(v);
}

/** Ticks or unticks an equipment on a row; unticking drops its settings' values. */
export function toggleEquipment(row: ExerciseRow, id: number): void {
  if (row.equipmentIds.includes(id)) {
    row.equipmentIds = row.equipmentIds.filter((e) => e !== id);
    const dropped = row.exercise?.equipments.find((eq) => eq.id === id)?.settings ?? [];
    const values = { ...row.settingValues };
    for (const setting of dropped) delete values[setting.id];
    row.settingValues = values;
  } else {
    row.equipmentIds = [...row.equipmentIds, id];
  }
}

/** Sets or clears (`null`, or an empty text) a setting's value on a row. */
export function setSettingValue(row: ExerciseRow, id: number, value: SettingValue | null): void {
  const values = { ...row.settingValues };
  if (value === null || value === '') delete values[id];
  else values[id] = value;
  row.settingValues = values;
}

/** The row's values, for the ticked equipment's settings only, in their order. */
export function rowSettingValues(row: ExerciseRow): SettingValueInput[] {
  return (row.exercise?.equipments ?? [])
    .filter((eq) => row.equipmentIds.includes(eq.id))
    .flatMap((eq) => eq.settings)
    .filter((setting) => row.settingValues[setting.id] !== undefined)
    .map((setting) => ({ setting_id: setting.id, value: row.settingValues[setting.id] }));
}

export function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const copy = [...list];
  [copy[i], copy[j]] = [copy[j], copy[i]];
  return copy;
}
