// Pure helpers for the tab-drag Drag Protocol (compatible with gridness/herdr-mods tab-drag).
// Speaks shared("tab-drag.active") and shared("tab-drag.target") without importing herdr.

export const DRAG_ACTIVE_KEY = "tab-drag.active";
export const DRAG_TARGET_KEY = "tab-drag.target";
export const MACHINE_UNFOLD_MS = 400;

export function readActiveDrag(raw) {
  return raw && typeof raw === "object" && typeof raw.id === "string" ? raw : null;
}

export function readDropTarget(raw, dragId) {
  if (!raw || typeof raw !== "object") return null;
  if (dragId && raw.dragId !== dragId) return null;
  return raw;
}

export function sameDropTarget(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.dragId === b.dragId &&
    a.kind === b.kind &&
    a.spaceId === b.spaceId &&
    (a.machine ?? null) === (b.machine ?? null)
  );
}

export function canDropOnSpace(drag, space) {
  if (!drag || !space) return false;
  if (space.id === drag.spaceId) return false;
  return (space.machine ?? null) === (drag.machine ?? null);
}

export function canDropNewSpace(drag, machine = undefined) {
  if (!drag) return false;
  if ((drag.tabCount ?? 0) <= 1) return false;
  if (machine !== undefined && (machine ?? null) !== (drag.machine ?? null)) return false;
  return true;
}

export function withAlpha(color, alphaHex) {
  if (typeof color !== "string") return `#60a6fa${alphaHex}`;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color + alphaHex;
  if (/^#[0-9a-f]{8}$/i.test(color)) return color.slice(0, 7) + alphaHex;
  return color;
}
