import { ColdPoint } from "./types";

/** Outside the limits set for the point in CookOps; a point without limits is never judged here. */
export function isOutOfLimits(point: ColdPoint | undefined | null, value: number): boolean {
  if (!point) return false;
  return (
    (point.min_temp_celsius !== null && value < Number(point.min_temp_celsius)) ||
    (point.max_temp_celsius !== null && value > Number(point.max_temp_celsius))
  );
}
