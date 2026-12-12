// Pure helpers for the Review and Sets screens (design §7.5–7.7).
import type { SavedItem, SavedSet } from "../data/sets";
import type { PlayItem } from "./cues";
import { GAP_TARGET_MS, OUT_TARGET_MS } from "./feedback";
import type { Reason, Session, TransitionRecord } from "./store";

export const REASON_LABELS: Record<Reason, string> = {
  "in-early": "μπήκε νωρίς",
  "in-late": "μπήκε αργά",
  "out-early": "βγήκε νωρίς",
  "out-late": "βγήκε αργά",
  "wrong-track": "δεν ταιριάζει στη διάθεση",
  "bad-order": "κακή σειρά",
  other: "άλλο",
};
export const REASONS = Object.keys(REASON_LABELS) as Reason[];

/** Out error in ms (actual minus planned end), or null when it was not measured. */
export const outErrorMs = (t: TransitionRecord): number | null =>
  t.actualOutSec === null ? null : Math.round((t.actualOutSec - t.plannedEndSec) * 1000);

/** True when the measured timing misses the target (|out error| > 250 ms or gap >= 300 ms). */
export function isOutOfTarget(t: TransitionRecord): boolean {
  if (t.skipped || t.interrupted) return false;
  const out = outErrorMs(t);
  return (out !== null && Math.abs(out) > OUT_TARGET_MS) || (t.gapMs !== null && t.gapMs >= GAP_TARGET_MS);
}

export interface ReviewRow {
  t: TransitionRecord;
  from: SavedItem | null;
  to: SavedItem | null;
  outErrMs: number | null;
  outOfTarget: boolean;
}

export function buildRows(session: Session, set: SavedSet | null): ReviewRow[] {
  const byId = new Map((set?.items ?? []).map((i) => [i.id, i]));
  return session.transitions.map((t) => ({
    t,
    from: byId.get(t.fromId) ?? null,
    to: byId.get(t.toId) ?? null,
    outErrMs: outErrorMs(t),
    outOfTarget: isOutOfTarget(t),
  }));
}

export const toggleReason = (reasons: Reason[], r: Reason): Reason[] =>
  reasons.includes(r) ? reasons.filter((x) => x !== r) : [...reasons, r];

export const uniqueSetIds = (sessions: Session[]): string[] => [...new Set(sessions.map((s) => s.setId))];

export const voteCounts = (s: Session) => ({
  up: s.transitions.filter((t) => t.vote === "up").length,
  down: s.transitions.filter((t) => t.vote === "down").length,
});


export const REPLAY_SEC = 15;

/** Two play items for replaying one transition: the last 15 s of A, then the first 15 s of B. */
export function replayPair(a: PlayItem, b: PlayItem): PlayItem[] {
  return [
    { ...a, segment: { startSec: Math.max(0, a.segment.endSec - REPLAY_SEC), endSec: a.segment.endSec } },
    { ...b, segment: { startSec: b.segment.startSec, endSec: b.segment.startSec + REPLAY_SEC } },
  ];
}
