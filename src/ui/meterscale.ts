// Console meter scale: 0 on the meter is -18 dBFS, Pk lights at -3 dBFS.
// Engine meters stay in dBFS; convert for display only.

export const METER_REF_DBFS = -18; // meter 0 = -18 dBFS
export const PK_DBFS = -3; // Pk light threshold

/** dBFS -> console meter units. */
export function toMeter(dbfs: number): number {
  return dbfs - METER_REF_DBFS;
}
/** console meter units -> dBFS. */
export function fromMeter(m: number): number {
  return m + METER_REF_DBFS;
}

/** Display range in meter units (main meter on the console reads -40..+12, plus Pk). */
export const METER_MIN = -40;
export const METER_MAX = 18; // = 0 dBFS, top of the bar
export const METER_TICKS = [-40, -30, -20, -10, -5, 0, 6, 12] as const;

/** Colour zones in meter units: green below 0, yellow 0..+12, red above +12. */
export const ZONE_YELLOW = 0;
export const ZONE_RED = 12;

/** One-line gain staging advice. */
export const TARGET_TEXT = 'Raise Gain until peaks sit between 0 and +12. Pk means too hot.';
