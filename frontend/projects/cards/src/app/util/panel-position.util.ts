/** Top-left corner of a floating panel, in viewport pixels. */
export interface PanelPosition {
  x: number;
  y: number;
}

/** The viewport area a panel must stay inside. */
export interface PanelBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Moves a panel of the given size back inside the bounds. A panel larger than
 * the bounds sticks to their top-left corner, so its header stays reachable. */
export function clampPanelPosition(
  position: PanelPosition,
  size: { width: number; height: number },
  bounds: PanelBounds,
): PanelPosition {
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(value, Math.max(min, max)));
  return {
    x: clamp(position.x, bounds.left, bounds.right - size.width),
    y: clamp(position.y, bounds.top, bounds.bottom - size.height),
  };
}

export function loadPanelPosition(key: string): PanelPosition | null {
  try {
    const raw = localStorage.getItem(key);
    const value = raw ? JSON.parse(raw) : null;
    return Number.isFinite(value?.x) && Number.isFinite(value?.y)
      ? { x: value.x, y: value.y }
      : null;
  } catch {
    return null;
  }
}

export function savePanelPosition(key: string, position: PanelPosition): void {
  try {
    localStorage.setItem(key, JSON.stringify({ x: position.x, y: position.y }));
  } catch {
    // localStorage unavailable (e.g. private browsing quota): the position is just not kept
  }
}
