import { Exercise, ExerciseEntry } from './models';
import {
  ExerciseRow,
  blankCircuit,
  blankExercise,
  initialFields,
  rowTotals,
  rowSettingValues,
  rowsFromEntries,
  setSettingValue,
  toEntries,
  toggleEquipment,
  toggleField,
} from './rows';

const row = (sets: ExerciseRow['sets']): ExerciseRow => ({ ...blankExercise(), sets });

describe('initialFields', () => {
  it('starts from the type defaults and adds the fields a set already has', () => {
    expect(initialFields('strength', [{ reps: 10 }])).toEqual(['reps', 'weight_kg']);
    expect(initialFields('cardio', [{ duration_s: 300, speed_kmh: 9 }])).toEqual([
      'duration_s',
      'distance_m',
      'speed_kmh',
    ]);
    expect(initialFields('strength', [{ reps: 8, difficulty: 7 }])).toEqual([
      'reps',
      'weight_kg',
      'difficulty',
    ]);
  });
});

describe('toggleField', () => {
  it('adds a column in field order', () => {
    const r = row([{ reps: 10, weight_kg: 40 }]);
    toggleField(r, 'difficulty');
    toggleField(r, 'duration_s');
    expect(r.fields).toEqual(['reps', 'weight_kg', 'duration_s', 'difficulty']);
  });

  it('hiding a column clears it from every set', () => {
    const r = row([
      { reps: 10, weight_kg: 40 },
      { reps: 8, weight_kg: 45 },
    ]);
    toggleField(r, 'weight_kg');
    expect(r.fields).toEqual(['reps']);
    expect(r.sets).toEqual([{ reps: 10 }, { reps: 8 }]);
  });
});

describe('rowTotals', () => {
  it('counts circuit members and sums the volume', () => {
    const circuit = blankCircuit();
    circuit.rows = [row([{ reps: 5, weight_kg: 10 }])];
    const bench = {
      ...row([
        { reps: 10, weight_kg: 40 },
        { reps: 10, weight_kg: 40 },
      ]),
      exercise: {} as Exercise,
    };
    expect(rowTotals([bench, circuit])).toEqual({ exercises: 2, sets: 3, volume: '850 kg' });
    expect(rowTotals([blankExercise()]).volume).toBeNull();
  });
});

describe('equipment', () => {
  const bench = {
    id: 7,
    name: 'Bench press',
    type: 'strength',
    muscles: [],
    equipments: [
      { id: 1, name: 'Barbell', settings: [] },
      {
        id: 2,
        name: 'Bench',
        settings: [
          { id: 20, name: 'Incline', type: 'number' },
          { id: 21, name: 'Pad', type: 'text' },
        ],
      },
    ],
  } as Exercise;

  it('loads the ticked equipment and sends it back as ids', () => {
    const entry = {
      id: 3,
      type: 'exercise',
      exercise_id: 7,
      exercise: bench,
      sets: [{ id: 9, reps: 5, weight_kg: 80 }],
      equipments: [bench.equipments[1]],
      setting_values: [],
    } as unknown as ExerciseEntry;
    const [r] = rowsFromEntries([entry]) as ExerciseRow[];
    expect(r.equipmentIds).toEqual([2]);
    toggleEquipment(r, 1);
    toggleEquipment(r, 2);
    expect(toEntries([r])).toEqual([
      {
        type: 'exercise',
        exercise_id: 7,
        sets: [{ reps: 5, weight_kg: 80 }],
        equipment_ids: [1],
        setting_values: [],
      },
    ]);
  });

  it('loads setting values, edits them and sends those of the ticked equipment', () => {
    const entry = {
      id: 3,
      type: 'exercise',
      exercise_id: 7,
      exercise: bench,
      sets: [{ id: 9, reps: 5 }],
      equipments: [bench.equipments[1]],
      setting_values: [
        { setting_id: 21, equipment_id: 2, name: 'Pad', type: 'text', value: 'low' },
        { setting_id: 20, equipment_id: 2, name: 'Incline', type: 'number', value: 30 },
      ],
    } as unknown as ExerciseEntry;
    const [r] = rowsFromEntries([entry]) as ExerciseRow[];
    expect(r.settingValues).toEqual({ 20: 30, 21: 'low' });
    setSettingValue(r, 21, '');
    setSettingValue(r, 20, 45);
    // In the equipment's setting order.
    expect(rowSettingValues(r)).toEqual([{ setting_id: 20, value: 45 }]);
    setSettingValue(r, 21, 'high');
    expect(rowSettingValues(r)).toEqual([
      { setting_id: 20, value: 45 },
      { setting_id: 21, value: 'high' },
    ]);
  });

  it('unticking an equipment drops its values', () => {
    const r: ExerciseRow = { ...blankExercise(), exercise: bench, equipmentIds: [1, 2] };
    setSettingValue(r, 20, 30);
    toggleEquipment(r, 2);
    expect(r.settingValues).toEqual({});
    toggleEquipment(r, 2);
    expect(rowSettingValues(r)).toEqual([]);
  });

  it('a blank row ticks nothing', () => {
    expect(blankExercise().equipmentIds).toEqual([]);
  });
});
