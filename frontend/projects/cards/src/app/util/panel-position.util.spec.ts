import { clampPanelPosition, loadPanelPosition, savePanelPosition } from './panel-position.util';

describe('clampPanelPosition', () => {
  const bounds = { left: 16, top: 80, right: 1000, bottom: 700 };
  const size = { width: 300, height: 400 };

  it('keeps a position that is already inside', () => {
    expect(clampPanelPosition({ x: 200, y: 100 }, size, bounds)).toEqual({ x: 200, y: 100 });
  });

  it('pulls a panel back from the top-left edges', () => {
    expect(clampPanelPosition({ x: -50, y: 0 }, size, bounds)).toEqual({ x: 16, y: 80 });
  });

  it('pulls a panel back from the bottom-right edges', () => {
    expect(clampPanelPosition({ x: 900, y: 650 }, size, bounds)).toEqual({ x: 700, y: 300 });
  });

  it('sticks a panel larger than the bounds to their top-left corner', () => {
    expect(clampPanelPosition({ x: 500, y: 500 }, { width: 2000, height: 2000 }, bounds)).toEqual({
      x: 16,
      y: 80,
    });
  });
});

describe('loadPanelPosition / savePanelPosition', () => {
  const KEY = 'test:panel-position';

  afterEach(() => localStorage.removeItem(KEY));

  it('returns null when nothing is stored', () => {
    expect(loadPanelPosition(KEY)).toBeNull();
  });

  it('reads back a saved position', () => {
    savePanelPosition(KEY, { x: 120, y: 240 });
    expect(loadPanelPosition(KEY)).toEqual({ x: 120, y: 240 });
  });

  it('returns null on corrupt or incomplete data', () => {
    localStorage.setItem(KEY, '{not json');
    expect(loadPanelPosition(KEY)).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ x: 'a', y: 3 }));
    expect(loadPanelPosition(KEY)).toBeNull();
  });
});
