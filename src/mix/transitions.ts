// How well two neighbouring tracks blend in Spotify Mix: close BPM and a compatible Camelot key.
// Spotify Mix beatmatches during the blend, but advises similar BPM and key for the smoothest result.
import { camelotDistance } from "./order";

/** BPM difference (relative to the slower track) above which a blend is flagged. */
export const MIX_BPM_TOLERANCE = 0.04;

export interface TransitionInfo {
  bpmDeltaPct: number | null; // rounded %, null when a BPM is missing
  keyOk: boolean | null; // same key, ±1 or A↔B; null when a key is missing
  smooth: boolean; // no known problem (missing data is not a problem)
}

type Pick = { features: { bpm: number | null; camelot: string | null } };

export function describeTransition(a: Pick, b: Pick): TransitionInfo {
  const [ba, bb] = [a.features.bpm, b.features.bpm];
  const delta = ba !== null && bb !== null ? Math.abs(ba - bb) / Math.min(ba, bb) : null;
  const [ka, kb] = [a.features.camelot, b.features.camelot];
  const keyOk = ka !== null && kb !== null ? camelotDistance(ka, kb) <= 0.3 : null;
  return {
    bpmDeltaPct: delta === null ? null : Math.round(delta * 100),
    keyOk,
    smooth: (delta === null || delta <= MIX_BPM_TOLERANCE + 1e-9) && keyOk !== false,
  };
}
