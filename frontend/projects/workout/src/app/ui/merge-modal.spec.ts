import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { provideI18n } from '@shared';

import en from '../../i18n/en.json';
import fr from '../../i18n/fr.json';
import { Exercise } from '../workout/models';
import { MergeModal } from './merge-modal';

const exercise = (id: number, name: string): Exercise => ({
  id,
  name,
  type: 'strength',
  muscles: [],
  equipments: [],
});

describe('MergeModal', () => {
  it('shows the counts that will move, then merges into the picked exercise', async () => {
    localStorage.setItem('language', 'en');
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideI18n({ en, fr })],
    });
    const source = exercise(1, 'Rowing barbell');
    const target = exercise(2, 'Bent over row');
    const fixture = TestBed.createComponent(MergeModal);
    fixture.componentRef.setInput('source', source);
    fixture.componentRef.setInput('exercises', [source, target]);
    const merged = vi.fn();
    fixture.componentInstance.merged.subscribe(merged);
    const http = TestBed.inject(HttpTestingController);
    const el = fixture.nativeElement as HTMLElement;

    TestBed.tick();
    http
      .expectOne('/api/workout/exercises/1/usage')
      .flush({ workouts: 3, templates: 1, circuits: 0 });
    const confirm = () => el.querySelector<HTMLButtonElement>('[data-testid="merge-confirm"]')!;
    await fixture.whenStable();
    expect(confirm().disabled).toBe(true);

    // The source isn't offered as a target.
    el.querySelector('input')!.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    const options = [...el.querySelectorAll('li[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining('Bent over row')]);
    options[0].dispatchEvent(new Event('mousedown'));
    await fixture.whenStable();

    expect(el.querySelector('[data-testid="merge-moves"]')!.textContent).toContain(
      '3 workout(s), 1 template(s) and 0 saved circuit(s) will use “Bent over row”',
    );
    confirm().click();
    const req = http.expectOne('/api/workout/exercises/1/merge');
    expect(req.request.body).toEqual({ into_id: 2 });
    req.flush(target);
    await fixture.whenStable();
    expect(merged).toHaveBeenCalledWith(target);
  });
});
