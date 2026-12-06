import { progressionChart } from './dashboard';
import { Stats } from './models';

type Line = Stats['progression'][number];

const line = (equipments: string[], points: [string, number][]): Line => ({
  exercise_id: 1,
  name: 'Bench press',
  equipments: equipments.map((name, i) => ({ id: i + 1 + name.length, name, settings: [] })),
  points: points.map(([date, w]) => ({ date, max_weight_kg: w, est_1rm_kg: w * 1.2 })),
});

describe('progressionChart', () => {
  it('a single line keeps max weight and estimated 1RM', () => {
    const chart = progressionChart(
      [
        line(
          [],
          [
            ['2026-10-05', 40],
            ['2026-10-12', 45],
          ],
        ),
      ],
      null,
    );
    expect(chart.series).toHaveLength(1);
    expect(chart.series[0]).toMatchObject({ slot: '1', oneRmSlot: '2', faded: false });
    expect(chart.series[0].oneRmPath).toBeTruthy();
    expect(chart.points.map((p) => p.date)).toEqual(['2026-10-05', '2026-10-12']);
  });

  it('several lines share the date axis, each in its own colour', () => {
    const none = line([], [['2026-10-01', 20]]);
    const machine = line(['Machine'], [['2026-10-05', 50]]);
    const dumbbells = line(
      ['Dumbbells', 'Bench'],
      [
        ['2026-10-01', 22],
        ['2026-10-12', 24],
      ],
    );
    const chart = progressionChart([none, dumbbells, machine], null);
    expect(chart.points.map((p) => p.date)).toEqual(['2026-10-01', '2026-10-05', '2026-10-12']);
    expect(chart.series.map((s) => [s.slot, s.label])).toEqual([
      ['none', ''],
      ['c1', 'Dumbbells + Bench'],
      ['c2', 'Machine'],
    ]);
    expect(chart.series.every((s) => s.oneRmPath === null)).toBe(true);
    // Lines skip the dates they have no point on.
    expect(chart.series[1].dots.map((d) => d.x)).toEqual([chart.points[0].x, chart.points[2].x]);
    expect(chart.points[0].values.map((v) => v.max_weight_kg)).toEqual([20, 22]);
  });

  it('focusing a line shows its 1RM and fades the others', () => {
    const chart = progressionChart(
      [line([], [['2026-10-01', 20]]), line(['Machine'], [['2026-10-05', 50]])],
      1,
    );
    expect(chart.series.map((s) => s.faded)).toEqual([true, false]);
    expect(chart.series[1].oneRmPath).toBeTruthy();
    expect(chart.series[0].oneRmPath).toBeNull();
  });
});
