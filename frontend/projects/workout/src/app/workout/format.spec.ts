import {
  entryNames,
  entryTotals,
  equipmentLabel,
  exercisesEquipments,
  matchesEquipment,
  matchesTemplate,
  setsVolume,
  summarizeSets,
} from './format';
import { Entry, Equipment } from './models';

const exercise = (name: string) =>
  ({ id: 1, type: 'exercise', exercise_id: 1, exercise: { name }, sets: [] }) as unknown as Entry;

describe('matchesTemplate', () => {
  const template = {
    name: 'Push day',
    exercises: [
      exercise('Bench press'),
      {
        id: 2,
        type: 'circuit',
        name: 'Finisher',
        duration_minutes: null,
        rounds: 3,
        exercises: [exercise('Dips')],
      },
    ] as Entry[],
  };

  it('matches every word against the name, circuit names and exercise names', () => {
    expect(matchesTemplate(template, '')).toBe(true);
    expect(matchesTemplate(template, 'push')).toBe(true);
    expect(matchesTemplate(template, 'BENCH day')).toBe(true);
    expect(matchesTemplate(template, 'finisher dips')).toBe(true);
    expect(matchesTemplate(template, 'bench squat')).toBe(false);
  });
});

describe('workout summary', () => {
  const ex = (id: number, name: string, sets: object[]) =>
    ({ id, type: 'exercise', exercise_id: id, exercise: { name }, sets }) as unknown as Entry;
  const entries = [
    ex(1, 'Bench press', [
      { reps: 10, weight_kg: 40 },
      { reps: 8, weight_kg: 0 },
      { reps: null, weight_kg: 50 },
    ]),
    {
      id: 9,
      type: 'circuit',
      name: null,
      duration_minutes: null,
      rounds: 2,
      exercises: [ex(2, 'Dips', [{ reps: 5, weight_kg: 10 }])],
    } as Entry,
  ];

  it('names each top-level entry and flags the one holding the exercise', () => {
    expect(entryNames(entries, 2)).toEqual([
      { name: 'Bench press', hit: false },
      { name: null, hit: true },
    ]);
    expect(entryNames(entries, null).some((n) => n.hit)).toBe(false);
  });

  it('counts exercises and sets with circuit members, and the volume', () => {
    expect(entryTotals(entries)).toEqual({ exercises: 2, sets: 4, volume: '450 kg' });
    expect(entryTotals([]).volume).toBeNull();
  });
});

describe('summarizeSets', () => {
  const labels = { reps: 'reps', difficulty: 'difficulty' };

  it('merges identical sets', () => {
    const sets = Array.from({ length: 8 }, () => ({ reps: 12, weight_kg: 40, duration_s: null }));
    expect(summarizeSets(sets, labels)).toEqual({
      count: 8,
      same: true,
      parts: ['12 reps @ 40 kg'],
    });
    expect(summarizeSets([], labels)).toEqual({ count: 0, same: true, parts: [] });
  });

  it('gives first → last per field when sets differ, a single value when a field is constant', () => {
    const sets = [
      { reps: 12, weight_kg: 60 },
      { reps: 10, weight_kg: 70 },
      { reps: 6, weight_kg: 90, difficulty: 8 },
    ];
    expect(summarizeSets(sets, labels)).toEqual({
      count: 3,
      same: false,
      parts: ['12 → 6 reps @ 60 → 90 kg', 'difficulty 8'],
    });
  });

  it('falls back to min–max when the first and last values are equal', () => {
    const sets = [{ duration_s: 300 }, { duration_s: 180 }, { duration_s: 300 }];
    expect(summarizeSets(sets, labels).parts).toEqual(['3min–5min']);
  });
});

describe('setsVolume', () => {
  it('sums reps × weight over weighted sets only', () => {
    expect(
      setsVolume([
        { reps: 10, weight_kg: 40 },
        { reps: 8, weight_kg: 0 },
        { reps: null, weight_kg: 50 },
      ]),
    ).toBe(400);
  });
});

describe('equipmentLabel', () => {
  it('joins the names, empty when none', () => {
    expect(equipmentLabel([{ name: 'Barbell' }, { name: 'Bench' }])).toBe('Barbell + Bench');
    expect(equipmentLabel([])).toBe('');
  });

  it('adds the settings with a value, in the setting order', () => {
    const machine = {
      id: 1,
      name: 'Machine',
      settings: [
        { id: 10, name: 'Seat' },
        { id: 11, name: 'Back' },
        { id: 12, name: 'Grip' },
      ],
    };
    const values = [
      { setting_id: 12, value: 'wide' },
      { setting_id: 10, value: 4.5 },
    ];
    expect(equipmentLabel([machine, { id: 2, name: 'Bench', settings: [] }], values)).toBe(
      'Machine (Seat 4.5 · Grip wide) + Bench',
    );
  });
});

describe('equipment filter', () => {
  const barbell: Equipment = { id: 1, name: 'Barbell', settings: [] };
  const bench: Equipment = { id: 2, name: 'Bench', settings: [] };
  const rope: Equipment = { id: 3, name: 'Rope', settings: [] };

  it('keeps only the exercises with one of the equipment', () => {
    const press = { equipments: [barbell, bench] };
    expect(matchesEquipment(press, [bench, rope])).toBe(true);
    expect(matchesEquipment(press, [rope])).toBe(false);
    expect(matchesEquipment({ equipments: [] }, [rope])).toBe(false);
  });

  it('keeps everything when nothing is selected', () => {
    expect(matchesEquipment({ equipments: [barbell] }, [])).toBe(true);
    expect(matchesEquipment({ equipments: [] }, [])).toBe(true);
  });

  it('lists the equipment of the exercises once, by name', () => {
    expect(
      exercisesEquipments([{ equipments: [rope, bench] }, { equipments: [barbell, bench] }]),
    ).toEqual([barbell, bench, rope]);
  });
});
