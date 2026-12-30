import { TestBed } from '@angular/core/testing';

import { provideI18n } from '@shared';

import en from '../../i18n/en.json';
import fr from '../../i18n/fr.json';
import { Equipment, Exercise } from '../workout/models';
import { ExercisePicker } from './exercise-picker';

const barbell: Equipment = { id: 1, name: 'Barbell', settings: [] };
const rope: Equipment = { id: 2, name: 'Rope', settings: [] };
const exercise = (id: number, name: string, equipments: Equipment[]): Exercise => ({
  id,
  name,
  type: 'strength',
  muscles: [],
  equipments,
});

async function setup(exercises: Exercise[]) {
  localStorage.setItem('language', 'en');
  TestBed.configureTestingModule({ providers: [provideI18n({ en, fr })] });
  const fixture = TestBed.createComponent(ExercisePicker);
  fixture.componentRef.setInput('exercises', exercises);
  const el = fixture.nativeElement as HTMLElement;
  document.body.append(el);
  await fixture.whenStable();
  return {
    fixture,
    el,
    input: el.querySelector('input')!,
    filter: el.querySelector<HTMLButtonElement>('[data-testid="picker-filter"]'),
    chip: (name: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.equip-chip')].find((c) =>
        c.textContent!.includes(name),
      )!,
    names: () =>
      [...el.querySelectorAll('li[role="option"]')].map((o) => o.firstChild!.textContent!.trim()),
  };
}

describe('ExercisePicker', () => {
  const catalog = [
    exercise(1, 'Bench press', [barbell]),
    exercise(2, 'Push-up', []),
    exercise(3, 'Rope pushdown', [rope]),
    exercise(4, 'Rope curl', [rope]),
  ];

  it('filters by equipment, together with the text', async () => {
    const { fixture, input, filter, chip, names } = await setup(catalog);
    filter!.click();
    await fixture.whenStable();
    expect(names()).toEqual(['Bench press', 'Push-up', 'Rope pushdown', 'Rope curl']);

    chip('Rope').click();
    await fixture.whenStable();
    expect(names()).toEqual(['Rope pushdown', 'Rope curl']);
    expect(filter!.textContent).toContain('1');

    input.value = 'push';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(names()).toEqual(['Rope pushdown']);

    chip('Rope').click();
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(names()).toHaveLength(4);
  });

  it('stays open while the focus moves inside it, closes when it leaves', async () => {
    const { fixture, el, input, filter, names } = await setup(catalog);
    input.focus();
    filter!.click();
    await fixture.whenStable();
    expect(names()).toHaveLength(4);

    filter!.blur();
    await fixture.whenStable();
    expect(el.querySelector('.picker-pop')).toBeNull();
  });

  it('has no filter button when no exercise has equipment', async () => {
    const { filter } = await setup([exercise(2, 'Push-up', [])]);
    expect(filter).toBeNull();
  });
});
