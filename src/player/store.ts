// Local storage for per-track cue corrections and player sessions (design §7.7).
import type { Correction } from "./cues";
import { FADE_IN_MS, FADE_OUT_MS } from "./feedback";

const CORRECTIONS_KEY = "sm.corrections.v1";
const SESSIONS_KEY = "sm.sessions.v1";
const MAX_SESSIONS = 30;

export type Reason = "in-early" | "in-late" | "out-early" | "out-late" | "wrong-track" | "bad-order" | "other";

export interface TransitionRecord {
  index: number; // position of B in the set
  fromId: string;
  toId: string;
  plannedEndSec: number;
  actualOutSec: number | null;
  plannedStartSec: number;
  actualInSec: number | null;
  gapMs: number | null;
  at: number;
  skipped: boolean;
  interrupted: boolean;
  vote: "up" | "down" | null;
  reasons: Reason[];
  comment: string;
}

export interface CorrectionEvent {
  at: number;
  trackId: string;
  point: "start" | "end";
  fromPhrases: number;
  toPhrases: number;
}

export interface Session {
  id: string;
  setId: string;
  setName: string;
  startedAt: number;
  endedAt: number | null;
  status: "active" | "ended";
  currentIndex: number;
  transitions: TransitionRecord[];
  corrections: CorrectionEvent[];
  errors: { at: number; message: string }[];
  exportedAt: number | null;
}

function readCorrections(): Record<string, Correction> {
  try {
    const v = JSON.parse(localStorage.getItem(CORRECTIONS_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function readSessions(): Session[] {
  try {
    const v = JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const loadCorrections = (): Record<string, Correction> => readCorrections();

export function adjustCorrection(
  trackId: string,
  point: "start" | "end",
  delta: 1 | -1,
): { ok: boolean; from: number; to: number } {
  const all = readCorrections();
  const cur = all[trackId] ?? { startPhrases: 0, endPhrases: 0 };
  const key = point === "start" ? "startPhrases" : "endPhrases";
  const from = cur[key] ?? 0;
  const to = from + delta;
  try {
    localStorage.setItem(CORRECTIONS_KEY, JSON.stringify({ ...all, [trackId]: { ...cur, [key]: to } }));
    return { ok: true, from, to };
  } catch {
    return { ok: false, from, to: from };
  }
}

export const listSessions = (): Session[] => readSessions().sort((a, b) => b.startedAt - a.startedAt);

export const loadSession = (id: string): Session | null => readSessions().find((s) => s.id === id) ?? null;

/** Drops sessions beyond MAX_SESSIONS (oldest exported or ended first, never `keepId`); returns them. */
function evict(list: Session[], keepId: string): Session[] {
  const dropped: Session[] = [];
  while (list.length > MAX_SESSIONS) {
    const byAge = [...list].sort((a, b) => a.startedAt - b.startedAt);
    const victim =
      byAge.find((x) => x.id !== keepId && (x.exportedAt !== null || x.status === "ended")) ??
      byAge.find((x) => x.id !== keepId) ??
      byAge[0];
    list.splice(list.indexOf(victim), 1);
    dropped.push(victim);
  }
  return dropped;
}

/** True when saving one more (new) session would remove a session that was never exported. */
export function wouldEvictUnexported(): boolean {
  const list = readSessions();
  const probe = { id: "(new session)", startedAt: Number.MAX_SAFE_INTEGER, status: "active", exportedAt: null } as Session;
  return evict([...list, probe], probe.id).some((x) => x.exportedAt === null);
}

export function saveSession(s: Session): boolean {
  const list = [...readSessions().filter((x) => x.id !== s.id), s];
  evict(list, s.id);
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export const findResumable = (): Session | null => listSessions().find((s) => s.status === "active") ?? null;

export const unexportedCount = (): number => readSessions().filter((s) => s.exportedAt === null).length;

/** Ends every active session except `exceptId`, so only one session is resumable at a time. */
export function endOtherActive(exceptId: string, now: number): void {
  for (const s of readSessions()) {
    if (s.status === "active" && s.id !== exceptId) saveSession({ ...s, status: "ended", endedAt: now });
  }
}

// Fade lengths chosen in the Player (ms). Kept per browser; the defaults come from feedback.ts.
const FADE_KEY = "sm.fade.v1";
export interface FadeSettings { outMs: number; inMs: number }
const okMs = (x: unknown, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= max;

export function loadFade(): FadeSettings {
  try {
    const v = JSON.parse(localStorage.getItem(FADE_KEY) ?? "null");
    if (v && okMs(v.outMs, 20000) && okMs(v.inMs, 20000)) return { outMs: v.outMs, inMs: v.inMs };
  } catch {
    /* broken data: use the defaults */
  }
  return { outMs: FADE_OUT_MS, inMs: FADE_IN_MS };
}

export function saveFade(f: FadeSettings): boolean {
  try {
    localStorage.setItem(FADE_KEY, JSON.stringify(f));
    return true;
  } catch {
    return false;
  }
}
