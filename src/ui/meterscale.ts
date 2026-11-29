// Console meter scale. On the target console the meter reads 0 at -18 dBFS
// and the Pk light comes on at -3 dBFS. All UI meters label levels on this
// scale so the numbers a volunteer learns here match the real desk.
// Engine meters stay in dBFS; convert only for display.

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

/** Gain staging advice, in meter units. */
export const TARGET_TEXT = 'Set gain so peaks land around 0 to +12 on the meter. Pk means too hot.';
