// Small pure helpers for the Player screen's text.
import { mmss } from "../components/format";

/** Seconds until the cut, never negative; null when the position is unknown. */
export function cutCountdownSec(endSec: number, positionSec: number | null): number | null {
  return positionSec === null ? null : Math.max(0, Math.round(endSec - positionSec));
}

export const cutText = (endSec: number, positionSec: number | null): string => {
  const s = cutCountdownSec(endSec, positionSec);
  return s === null ? "κόψιμο: —" : `κόψιμο σε ${mmss(s)}`;
};

export const enterText = (startSec: number): string => `μπαίνει στο ${mmss(startSec)}`;
