/**
 * Geometry and thresholds for the slide-to-confirm control.
 *
 * Pure functions only: the pointer maths (including dragging beyond either edge) and the
 * release threshold are the parts that break in production, so they are unit-tested
 * instead of being buried in an event handler.
 */

/** A release must reach this share of the track to confirm. */
export const SLIDE_CONFIRM_THRESHOLD = 0.8;

/** Used only if the handle cannot be measured (e.g. first paint before layout). */
export const SLIDE_HANDLE_FALLBACK_PX = 56;

export type SlideTrack = { left: number; width: number };

export function clamp01(value: number): number {
  // NaN (an unmeasurable pointer) is 0; ±Infinity is an ordinary out-of-range value.
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Progress of the handle for a pointer at `clientX`.
 *
 * The handle's centre follows the pointer, and the track's usable travel is its width
 * minus the handle, so a pointer dragged past either end simply clamps to 0 or 1 rather
 * than escaping the component.
 */
export function slideProgress(clientX: number, track: SlideTrack, handleWidth: number): number {
  const usableHandle = Number.isFinite(handleWidth) && handleWidth > 0 ? handleWidth : 0;
  const travel = Math.max(0, track.width - usableHandle);
  if (travel === 0) return 0;
  return clamp01((clientX - track.left - usableHandle / 2) / travel);
}

/** True when releasing at this progress should confirm. */
export function shouldConfirm(progress: number, threshold = SLIDE_CONFIRM_THRESHOLD): boolean {
  return clamp01(progress) >= threshold;
}

/** Accessible value text: "Slide to end session, 40 percent". */
export function slideValueText(progress: number, label: string): string {
  return `${label}, ${Math.round(clamp01(progress) * 100)} percent`;
}
