import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideI18n } from '@shared';

import en from '../../../i18n/en.json';
import fr from '../../../i18n/fr.json';
import { Equipment, Exercise } from '../../workout/models';
import { Exercises } from './exercises';

const barbell: Equipment = { id: 1, name: 'Barbell', settings: [] };
const treadmill: Equipment = { id: 2, name: 'Treadmill', settings: [] };
const catalog: Exercise[] = [
  { id: 1, name: 'Bench press', type: 'strength', muscles: [], equipments: [barbell] },
  { id: 2, name: 'Push-up', type: 'strength', muscles: [], equipments: [] },
  { id: 3, name: 'Running', type: 'cardio', muscles: [], equipments: [treadmill] },
  { id: 4, name: 'Sled push', type: 'strength', muscles: [], equipments: [treadmill] },
];

describe('Exercises', () => {
  it('filters by equipment, together with the type', async () => {
    localStorage.setItem('language', 'en');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideI18n({ en, fr }),
      ],
    });
    const fixture = TestBed.createComponent(Exercises);
    const el = fixture.nativeElement as HTMLElement;
    TestBed.tick();
    TestBed.inject(HttpTestingController).expectOne('/api/workout/exercises').flush(catalog);
    await fixture.whenStable();
    const names = () =>
      [...el.querySelectorAll('[data-testid="exercise"] .link')].map((b) => b.textContent);
    expect(names()).toEqual(['Bench press', 'Push-up', 'Running', 'Sled push']);

    el.querySelector<HTMLButtonElement>('[data-testid="equipment-filter"]')!.click();
    await fixture.whenStable();
    const [, treadmillChip] = el.querySelectorAll<HTMLButtonElement>('.equip-chip');
    treadmillChip.click();
    await fixture.whenStable();
    expect(names()).toEqual(['Running', 'Sled push']);

    const type = el.querySelector('select')!;
    type.value = 'cardio';
    type.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(names()).toEqual(['Running']);

    type.value = '';
    type.dispatchEvent(new Event('change'));
    treadmillChip.click();
    await fixture.whenStable();
    expect(names()).toHaveLength(4);
  });
});
