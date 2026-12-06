import { checkFile } from './files';

describe('checkFile equipments', () => {
  it('takes plain names and equipments with settings', () => {
    const file = ['Bench', { name: 'Machine', settings: [{ name: 'Seat', type: 'number' }] }];
    expect(checkFile(file, 'equipments')).toBeNull();
  });

  it('points at the first bad row', () => {
    expect(checkFile(['Bench', 3], 'equipments')).toBe('[1]: not a name or an equipment');
    expect(checkFile([{ name: 'M', settings: 'Seat' }], 'equipments')).toBe(
      '[0]: "settings" must be a list',
    );
  });
});
