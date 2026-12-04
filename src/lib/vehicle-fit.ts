/**
 * Vehicle-fit advisory: will this car go into this space?
 *
 * Pure and deliberately conservative. It compares only dimensions both sides actually have:
 * a missing vehicle height or a slot without a limit yields "unknown", never a guess, and a
 * space with no limits at all can never be called a mismatch. The verdict is advice — booking
 * is never blocked by it (the server re-quotes and enforces availability regardless).
 */

export type FitVerdict =
  | { kind: "unknown" }
  | { kind: "fits" }
  | { kind: "too_tall"; limitCm: number; vehicleCm: number }
  | { kind: "too_wide"; limitCm: number; vehicleCm: number };

export type VehicleDimensions = {
  height_cm?: number | null;
  width_cm?: number | null;
};

export type SlotClearance = {
  height_limit_cm?: number | null;
  width_limit_cm?: number | null;
};

/** Matches the vehicles table checks (migration 0020). */
export const MIN_VEHICLE_CM = 50;
export const MAX_VEHICLE_CM = 400;

/** Positive, finite centimetres, or null. Zero and negatives are "not provided". */
function usableCm(value: number | null | undefined): number | null {
  if (value == null) return null;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** "1.95 m" — the unit a driver thinks in. */
export function formatCentimetres(cm: number | null | undefined): string | null {
  const value = usableCm(cm);
  return value == null ? null : `${(value / 100).toFixed(2)} m`;
}

/**
 * Parse a form field. Blank means "not provided" (null); anything outside the allowed range
 * or not a number means the field is invalid (undefined), so the caller can show an error
 * instead of silently saving a typo.
 */
export function parseCentimetres(raw: string): number | null | undefined {
  const text = raw.trim();
  if (text === "") return null;
  const value = Number(text);
  if (!Number.isInteger(value)) return undefined;
  if (value < MIN_VEHICLE_CM || value > MAX_VEHICLE_CM) return undefined;
  return value;
}

/**
 * Compare a vehicle against a slot's limits. Height is reported first because it is the
 * mismatch drivers actually hit (basement car parks, roof racks).
 */
export function fitVerdict(
  vehicle: VehicleDimensions | null | undefined,
  slot: SlotClearance | null | undefined,
): FitVerdict {
  const vehicleHeight = usableCm(vehicle?.height_cm);
  const vehicleWidth = usableCm(vehicle?.width_cm);
  const limitHeight = usableCm(slot?.height_limit_cm);
  const limitWidth = usableCm(slot?.width_limit_cm);

  let compared = false;
  if (vehicleHeight != null && limitHeight != null) {
    compared = true;
    if (vehicleHeight > limitHeight)
      return { kind: "too_tall", limitCm: limitHeight, vehicleCm: vehicleHeight };
  }
  if (vehicleWidth != null && limitWidth != null) {
    compared = true;
    if (vehicleWidth > limitWidth)
      return { kind: "too_wide", limitCm: limitWidth, vehicleCm: vehicleWidth };
  }
  return compared ? { kind: "fits" } : { kind: "unknown" };
}

export function isFitWarning(verdict: FitVerdict): boolean {
  return verdict.kind === "too_tall" || verdict.kind === "too_wide";
}

/** Driver-facing sentence with the numbers, or null when there is nothing to say. */
export function fitMessage(verdict: FitVerdict): string | null {
  if (verdict.kind === "too_tall") {
    return `Clearance ${formatCentimetres(verdict.limitCm)} — your car is ${formatCentimetres(
      verdict.vehicleCm,
    )}.`;
  }
  if (verdict.kind === "too_wide") {
    return `Space is ${formatCentimetres(verdict.limitCm)} wide — your car is ${formatCentimetres(
      verdict.vehicleCm,
    )}.`;
  }
  return null;
}
