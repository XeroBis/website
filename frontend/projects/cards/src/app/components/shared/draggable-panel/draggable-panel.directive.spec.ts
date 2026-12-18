import { ChangeDetectionStrategy, Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DraggablePanelDirective } from './draggable-panel.directive';

const KEY = 'test:draggable-panel';

@Component({
  imports: [DraggablePanelDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside abDraggablePanel="${KEY}">
      <button type="button" data-drag-handle>Header</button>
      <p>Body</p>
    </aside>
  `,
})
class HostComponent {
  readonly panel = viewChild.required(DraggablePanelDirective);
}

function stubViewport(desktop: boolean): void {
  vi.stubGlobal('matchMedia', () => ({ matches: desktop }));
}

function pointer(type: string, target: Element, clientX: number, clientY: number): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }));
}

async function render() {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const aside = fixture.nativeElement.querySelector('aside') as HTMLElement;
  return { fixture, aside, panel: fixture.componentInstance.panel() };
}

describe('DraggablePanelDirective', () => {
  afterEach(() => {
    localStorage.removeItem(KEY);
    vi.unstubAllGlobals();
  });

  it('keeps the stylesheet position until dragged', async () => {
    stubViewport(true);
    const { aside, panel } = await render();
    expect(panel.position()).toBeNull();
    expect(aside.style.left).toBe('');
  });

  it('restores a stored position, pulled back inside the window', async () => {
    stubViewport(true);
    localStorage.setItem(KEY, JSON.stringify({ x: 50_000, y: 50_000 }));
    const { fixture, aside, panel } = await render();
    fixture.detectChanges();
    expect(panel.position()).toEqual({ x: window.innerWidth - 16, y: window.innerHeight - 16 });
    expect(aside.style.right).toBe('auto');
  });

  it('moves with the handle and remembers where it was dropped', async () => {
    stubViewport(true);
    const { aside, panel } = await render();
    const handle = aside.querySelector('[data-drag-handle]')!;
    pointer('pointerdown', handle, 0, 0);
    pointer('pointermove', aside, 200, 150);
    pointer('pointerup', aside, 200, 150);
    expect(panel.position()).toEqual({ x: 200, y: 150 });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ x: 200, y: 150 });
  });

  it('does not move when grabbed outside the handle', async () => {
    stubViewport(true);
    const { aside, panel } = await render();
    pointer('pointerdown', aside.querySelector('p')!, 0, 0);
    pointer('pointermove', aside, 200, 150);
    expect(panel.position()).toBeNull();
  });

  it('never moves on phones and drops its position there', async () => {
    stubViewport(true);
    localStorage.setItem(KEY, JSON.stringify({ x: 100, y: 100 }));
    const { aside, panel } = await render();
    expect(panel.position()).not.toBeNull();
    stubViewport(false);
    window.dispatchEvent(new Event('resize'));
    expect(panel.position()).toBeNull();
    pointer('pointerdown', aside.querySelector('[data-drag-handle]')!, 0, 0);
    pointer('pointermove', aside, 200, 150);
    expect(panel.position()).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ x: 100, y: 100 });
  });
});
