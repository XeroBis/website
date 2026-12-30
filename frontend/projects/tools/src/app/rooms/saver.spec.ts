import { Saver } from './saver';

describe('Saver', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves once, a moment after the last change', async () => {
    const saver = new Saver(500);
    const run = vi.fn(() => Promise.resolve());
    saver.schedule('a', run);
    vi.advanceTimersByTime(300);
    saver.schedule('a', run);
    vi.advanceTimersByTime(300);
    expect(run).not.toHaveBeenCalled();
    expect(saver.state()).toBe('saving');
    await vi.advanceTimersByTimeAsync(200);
    expect(run).toHaveBeenCalledTimes(1);
    expect(saver.state()).toBe('saved');
  });

  it('keeps keys apart and flushes them all at once', async () => {
    const saver = new Saver(500);
    const a = vi.fn(() => Promise.resolve());
    const b = vi.fn(() => Promise.resolve());
    saver.schedule('a', a);
    saver.schedule('b', b);
    await saver.flush();
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('waits for a save already on its way when flushed', async () => {
    const saver = new Saver(500);
    let done = () => {};
    saver.schedule('a', () => new Promise<void>((resolve) => (done = resolve)));
    await vi.advanceTimersByTimeAsync(500);
    let flushed = false;
    const flush = saver.flush().then(() => (flushed = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);
    done();
    await flush;
    expect(flushed).toBe(true);
  });

  it('shows a failure until a save works', async () => {
    const saver = new Saver(500);
    saver.schedule('a', () => Promise.reject(new Error('offline')));
    await saver.flush();
    expect(saver.state()).toBe('error');
    saver.schedule('a', () => Promise.resolve());
    await saver.flush();
    expect(saver.state()).toBe('saved');
  });

  it('forgets what is waiting when cancelled', async () => {
    const saver = new Saver(500);
    const run = vi.fn(() => Promise.resolve());
    saver.schedule('a', run);
    saver.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();
    expect(saver.state()).toBe('saved');
  });
});
