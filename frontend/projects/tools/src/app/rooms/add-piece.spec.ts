import { ComponentFixture, TestBed } from '@angular/core/testing';

import { settle, setup, text } from '../testing';
import { AddPiece, NewPiece } from './add-piece';

describe('AddPiece', () => {
  let fixture: ComponentFixture<AddPiece>;
  let el: HTMLElement;
  let added: NewPiece[];

  const inputs = () => [...el.querySelectorAll('input')];
  const button = () => el.querySelector('button')!;
  const notes = () => [...el.querySelectorAll('.add-note')].map(text);

  async function type(index: number, value: string) {
    inputs()[index].value = value;
    inputs()[index].dispatchEvent(new Event('input'));
    await settle(fixture);
  }

  beforeEach(async () => {
    setup();
    fixture = TestBed.createComponent(AddPiece);
    el = fixture.nativeElement;
    added = [];
    fixture.componentInstance.add.subscribe((piece) => added.push(piece));
    await settle(fixture);
  });

  it('gives the name, trimmed, and the size, then starts over', async () => {
    await type(0, '  Rack à squat ');
    await type(1, '120');
    await type(2, '140');
    await type(3, '210');
    button().click();
    await settle(fixture);
    expect(added).toEqual([{ name: 'Rack à squat', size: { w: 120, d: 140, h: 210 } }]);
    expect(inputs().map((i) => i.value)).toEqual(['', '100', '60', '75']);
    expect(el.querySelector('.add-note')!.classList).not.toContain('bad');
  });

  it('asks for a name, in red only once the field was used', async () => {
    const note = el.querySelector('.add-note')!;
    expect(button().disabled).toBe(true);
    expect(text(note)).toBe('Donnez un nom au meuble.');
    expect(note.classList).not.toContain('bad');
    await type(0, '   ');
    expect(button().disabled).toBe(true);
    expect(note.classList).toContain('bad');
  });

  it('refuses a name over 100 characters', async () => {
    await type(0, 'a'.repeat(100));
    expect(button().disabled).toBe(false);
    expect(notes()).toEqual(['', '']);
    await type(0, 'a'.repeat(101));
    expect(button().disabled).toBe(true);
    expect(notes()[0]).toBe('100 caractères au maximum.');
  });

  it.each(['0', '0.5', '', '10001'])('refuses a size of "%s"', async (value) => {
    await type(0, 'Tapis');
    await type(3, value);
    expect(button().disabled).toBe(true);
    expect(notes()[1]).toBe('Chaque dimension va de 1 à 10 000 cm.');
    await type(3, '1');
    expect(button().disabled).toBe(false);
    expect(notes()[1]).toBe('');
  });
});
