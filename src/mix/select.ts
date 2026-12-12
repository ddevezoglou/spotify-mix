// Track selection: mood (energy + dark/bright) and vocals. A track must pass both gates.
// There is no genre gate: the source playlist is the genre (design 2026-12-12).
import type { TrackProfile } from "../data/profile";
import { ENERGY_WAVE, type SetSpec } from "./spec";

export type ExcludeReason = "no-data" | "bpm" | "mood" | "vocals" | "duplicate";
export interface Scored { profile: TrackProfile; mood: number; vocals: number; total: number }
export interface Selection { passed: Scored[]; excluded: { profile: TrackProfile; reason: ExcludeReason }[] }

const MOOD_MIN = 0.5;
const MAX_MOOD_TERM = 0.6; // each available mood term (energy, valence) must also stay within this distance
const MISSING_TERM = 0.3;
const SOME_VOCALS_MIN_INSTRUMENTALNESS = 0.2;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Distance terms 0 (on target) .. 1 (far); null when the feature is missing. */
function moodTerms(p: TrackProfile, spec: SetSpec): { energy: number | null; valence: number | null } {
  const { energy, valence } = p.features;
  return {
    energy: energy === null ? null : clamp01(Math.max(0, Math.abs(energy - spec.energy) - ENERGY_WAVE) / 0.4),
    valence: valence === null ? null : clamp01(Math.abs(valence - spec.valence) / 0.5),
  };
}

function moodScore(p: TrackProfile, spec: SetSpec): number {
  const t = moodTerms(p, spec);
  if (t.energy === null && t.valence === null) return 0.4;
  return 1 - ((t.energy ?? MISSING_TERM) + (t.valence ?? MISSING_TERM)) / 2;
}

function moodPasses(p: TrackProfile, spec: SetSpec, mood: number): boolean {
  const t = moodTerms(p, spec);
  return mood >= MOOD_MIN && [t.energy, t.valence].every((x) => x === null || x <= MAX_MOOD_TERM);
}

/** 1 when the track meets the vocals choice, else 0. */
function vocalsScore(p: TrackProfile, spec: SetSpec): number {
  const inst = p.features.instrumentalness;
  if (spec.vocals === "none" && !p.soundTags.includes("instrumental")) return 0;
  if (spec.vocals === "some" && inst !== null && inst < SOME_VOCALS_MIN_INSTRUMENTALNESS) return 0;
  return 1;
}

export function scoreTrack(p: TrackProfile, spec: SetSpec): Scored {
  const mood = moodScore(p, spec);
  const vocals = vocalsScore(p, spec);
  return { profile: p, mood, vocals, total: mood + vocals };
}

export function selectTracks(profiles: TrackProfile[], spec: SetSpec): Selection {
  const passed: Scored[] = [];
  const excluded: Selection["excluded"] = [];
  // Registries of PASSED tracks only, so an excluded copy never blocks a usable one.
  const ids = new Set<string>();
  const isrcs = new Set<string>();
  for (const profile of profiles) {
    const { id, isrc } = profile.track;
    if (ids.has(id) || (isrc !== null && isrcs.has(isrc))) { excluded.push({ profile, reason: "duplicate" }); continue; }
    const { energy, valence } = profile.features;
    if (!profile.hasEnoughData || (energy === null && valence === null)) { excluded.push({ profile, reason: "no-data" }); continue; }
    const bpm = profile.features.bpm;
    if (bpm === null || bpm < spec.bpm[0] || bpm > spec.bpm[1]) { excluded.push({ profile, reason: "bpm" }); continue; }
    const s = scoreTrack(profile, spec);
    const reason: ExcludeReason | null = !moodPasses(profile, spec, s.mood) ? "mood" : s.vocals === 0 ? "vocals" : null;
    if (reason) { excluded.push({ profile, reason }); continue; }
    passed.push(s);
    ids.add(id);
    if (isrc !== null) isrcs.add(isrc);
  }
  passed.sort((a, b) => b.total - a.total);
  return { passed, excluded };
}
