// Pure music helpers: tempo cleanup, Camelot keys, phrase-aligned segment planning.
// Tempo works for any genre: the playlist itself sets the tempo centre.

/** BPM values the app accepts (form limits and fitted tempos). */
export const TEMPO_LIMITS: [number, number] = [60, 200];
const FOLD: [number, number] = [70, 180]; // octave band used when there is no centre
const KEEP_DIST = 0.75; // log2 distance from the centre below which a reading is kept as is

/** Moves a reading by octaves into 70–180 BPM. */
function foldTempo(bpm: number): number {
  let x = bpm;
  while (x < FOLD[0]) x *= 2;
  while (x >= FOLD[1]) x /= 2;
  return x;
}

/** The playlist's tempo centre: the median of all readings folded into 70–180. Null without readings. */
export function tempoCenter(readings: (number | null | undefined)[]): number | null {
  const xs = readings.filter((b): b is number => !!b && b > 0).map(foldTempo).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/**
 * Fixes half/double-time readings: picks the octave (×1, ×2, ÷2) within 60–200 BPM that is closest
 * to the playlist's tempo centre. Without a centre, folds into 70–180.
 */
export function fitTempo(bpm: number | null | undefined, center: number | null): number | null {
  if (!bpm || bpm <= 0) return null;
  if (center === null) return foldTempo(bpm);
  const [min, max] = TEMPO_LIMITS;
  const dist = (x: number) => Math.abs(Math.log2(x / center));
  // A misread tempo is off by a factor of 2. Keep a reading that is less than ~68% away from the
  // centre: it is more likely a genuinely different tempo (e.g. a 90 BPM track in a 130 BPM playlist).
  if (bpm >= min && bpm <= max && dist(bpm) <= KEEP_DIST) return bpm;
  const candidates = [bpm, bpm * 2, bpm / 2].filter((x) => x >= min && x <= max);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, x) => (dist(x) < dist(best) ? x : best));
}

const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // index = pitch class (C=0)
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

/** Pitch class (0-11) + mode (1 major, 0 minor) → Camelot code such as "8A". */
export function toCamelot(key: number, mode: number): string | null {
  if (key < 0 || key > 11) return null;
  return mode === 1 ? `${CAMELOT_MAJOR[key]}B` : `${CAMELOT_MINOR[key]}A`;
}

export const barSeconds = (bpm: number) => 240 / bpm; // 4 beats per bar

export type SegmentMode = "full" | "club" | "fast";

export interface Segment {
  startSec: number;
  endSec: number;
}

export const GRID_BARS = 16; // cues land on 16-bar phrase boundaries
export const SEGMENT_BARS: Record<Exclude<SegmentMode, "full">, number> = { fast: 64, club: 112 };
export const CLUB_LEAD_IN_BARS = 48; // club mode starts with the groove before the drop

/**
 * Pick which part of a track to play. Heuristic: tracks start on a downbeat and are built
 * from 16/32-bar phrases; the main drop sits around the middle of an extended mix.
 */
export function planSegment(opts: { durationSec: number; bpm: number | null; mode: SegmentMode }): Segment {
  const { durationSec, bpm, mode } = opts;
  if (mode === "full" || !bpm) return { startSec: 0, endSec: durationSec };

  const bar = barSeconds(bpm);
  const phrase = bar * GRID_BARS;
  const snap = (t: number) => Math.floor(t / phrase + 1e-9) * phrase;

  const dropStart = snap(durationSec * (durationSec >= 300 ? 0.5 : 0.35));
  const length = SEGMENT_BARS[mode] * bar;
  let start = mode === "club" ? dropStart - CLUB_LEAD_IN_BARS * bar : dropStart;
  start = Math.max(0, start);
  if (start + length > durationSec) start = Math.max(0, snap(durationSec - length));

  return { startSec: start, endSec: Math.min(durationSec, start + length) };
}
