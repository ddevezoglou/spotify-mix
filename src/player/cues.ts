// Effective cue points: the set's planned segment plus the user's whole-phrase corrections.
import { GRID_BARS, barSeconds, type Segment } from "../mix/music";
import type { CutStyle } from "../mix/spec";
import type { SavedSet } from "../data/sets";

export const MIN_SEGMENT_BARS = 64;

/** Shifts of the start and end cue, in 16-bar phrases (negative = earlier). */
export interface Correction {
  startPhrases: number;
  endPhrases: number;
}

export interface PlayItem {
  id: string;
  uri: string;
  name: string;
  artists: string;
  bpm: number | null;
  camelot: string | null;
  energy: number | null;
  durationSec: number;
  planned: Segment; // as stored in the set
  segment: Segment; // after the user's correction
}

/** Cues can only be moved on a known beat grid, and never when the whole track plays. */
export const canCorrect = (bpm: number | null, cutStyle: CutStyle): boolean => bpm !== null && bpm > 0 && cutStyle !== "full";

export function effectiveSegment(
  planned: Segment,
  bpm: number | null,
  durationSec: number,
  cutStyle: CutStyle,
  c?: Correction,
): Segment {
  if (!c || !bpm || !canCorrect(bpm, cutStyle)) return planned;
  const phrase = barSeconds(bpm) * GRID_BARS;
  const min = barSeconds(bpm) * MIN_SEGMENT_BARS;
  const clamp = (t: number) => Math.min(durationSec, Math.max(0, t));

  let start = clamp(planned.startSec + c.startPhrases * phrase);
  let end = clamp(planned.endSec + c.endPhrases * phrase);
  if (end - start < min) {
    end = Math.min(durationSec, start + min);
    if (end - start < min) start = Math.max(0, end - min);
  }
  return { startSec: start, endSec: end };
}

export function toPlayItems(set: SavedSet, corrections: Record<string, Correction>): PlayItem[] {
  return set.items.map((it) => {
    const durationSec = it.durationSec ?? it.segment.endSec;
    return {
      id: it.id,
      uri: it.uri,
      name: it.name,
      artists: it.artists,
      bpm: it.bpm,
      camelot: it.camelot,
      energy: it.energy,
      durationSec,
      planned: it.segment,
      segment: effectiveSegment(it.segment, it.bpm, durationSec, set.spec.cutStyle, corrections[it.id]),
    };
  });
}
