// Session feedback model and JSON export (design §7.4–7.6). All functions are pure.
import type { SavedSet } from "../data/sets";
import { CLUB_LEAD_IN_BARS, GRID_BARS, SEGMENT_BARS } from "../mix/music";
import { MIN_SEGMENT_BARS, type Correction } from "./cues";
import type { CorrectionEvent, Session, TransitionRecord } from "./store";

// Default fade lengths (the Player lets the user change them). 0.9 s / 0.2 s was too short to hear.
export const FADE_OUT_MS = 3000;
export const FADE_IN_MS = 1000;
export const OUT_TARGET_MS = 250;
export const GAP_TARGET_MS = 300;

export interface TransitionTiming {
  index: number;
  fromId: string;
  toId: string;
  plannedEndSec: number;
  actualOutSec: number | null;
  plannedStartSec: number;
  actualInSec: number | null;
  gapMs: number | null;
  skipped: boolean;
  interrupted: boolean;
}

export const RULES = {
  version: "rules-1",
  gridBars: GRID_BARS,
  segmentBars: { ...SEGMENT_BARS },
  clubLeadInBars: CLUB_LEAD_IN_BARS,
  minSegmentBars: MIN_SEGMENT_BARS,
  fadeOutMs: FADE_OUT_MS,
  fadeInMs: FADE_IN_MS,
};

export const newSession = (set: SavedSet, id: string, now: number): Session => ({
  id,
  setId: set.id,
  setName: set.spec.name,
  startedAt: now,
  endedAt: null,
  status: "active",
  currentIndex: 0,
  transitions: [],
  corrections: [],
  errors: [],
  exportedAt: null,
});

// Every updater that changes a session clears `exportedAt`: the last export no longer holds all of
// it. Only the export path sets `exportedAt`.

export const addTransition = (s: Session, t: TransitionTiming, now: number): Session => ({
  ...s,
  transitions: [...s.transitions, { ...t, at: now, vote: null, reasons: [], comment: "" }],
  exportedAt: null,
});

export function voteLast(s: Session, vote: "up" | "down"): Session {
  if (s.transitions.length === 0) return s;
  const last = s.transitions.length - 1;
  return { ...s, transitions: s.transitions.map((t, i) => (i === last ? { ...t, vote } : t)), exportedAt: null };
}

/** Patches the transition at array position `pos` (set indexes repeat after a jump back). */
export const updateTransition = (
  s: Session,
  pos: number,
  patch: Partial<Pick<TransitionRecord, "vote" | "reasons" | "comment">>,
): Session => ({
  ...s,
  transitions: s.transitions.map((t, k) => (k === pos ? { ...t, ...patch } : t)),
  exportedAt: null,
});

export const addCorrectionEvent = (s: Session, e: CorrectionEvent): Session => ({
  ...s,
  corrections: [...s.corrections, e],
  exportedAt: null,
});

export const addError = (s: Session, message: string, now: number): Session => ({
  ...s,
  errors: [...s.errors, { at: now, message }],
  exportedAt: null,
});

export const setPosition = (s: Session, index: number): Session => ({ ...s, currentIndex: index, exportedAt: null });

export const endSession = (s: Session, now: number): Session => ({ ...s, status: "ended", endedAt: now, exportedAt: null });

export interface TimingStats {
  count: number;
  outErrMsP50: number | null;
  outErrMsMax: number | null;
  gapMsP50: number | null;
  gapMsMax: number | null;
  withinTarget: number;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const maxAbs = (xs: number[]): number | null => (xs.length ? Math.max(...xs.map(Math.abs)) : null);

export function timingStats(ts: TransitionRecord[]): TimingStats {
  const used = ts
    .filter((t) => !t.skipped && !t.interrupted && t.actualOutSec !== null && t.gapMs !== null)
    .map((t) => ({ out: ((t.actualOutSec as number) - t.plannedEndSec) * 1000, gap: t.gapMs as number }));
  const outs = used.map((u) => u.out);
  const gaps = used.map((u) => u.gap);
  return {
    count: used.length,
    outErrMsP50: median(outs),
    outErrMsMax: maxAbs(outs),
    gapMsP50: median(gaps),
    gapMsMax: gaps.length ? Math.max(...gaps) : null,
    withinTarget: used.filter((u) => Math.abs(u.out) <= OUT_TARGET_MS && u.gap < GAP_TARGET_MS).length,
  };
}

export interface FeedbackExport {
  schemaVersion: 1;
  exportedAt: number;
  rules: typeof RULES;
  corrections: Record<string, Correction>;
  sessions: (Session & { set: SavedSet | null; stats: TimingStats })[];
}

export const buildExport = (
  sessions: Session[],
  sets: SavedSet[],
  corrections: Record<string, Correction>,
  now: number,
): FeedbackExport => ({
  schemaVersion: 1,
  exportedAt: now,
  rules: RULES,
  corrections,
  sessions: sessions.map((s) => ({
    ...s,
    set: sets.find((x) => x.id === s.setId) ?? null,
    stats: timingStats(s.transitions),
  })),
});

export function exportFilename(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `spotify-mix-feedback-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}
