import { TEMPO_LIMITS } from "./music";

export type Vocals = "none" | "some" | "any";
export type CutStyle = "full" | "club" | "fast";

// No genre field: the source playlist is the genre (design 2026-12-12).
export interface SetSpec {
  name: string;
  bpm: [number, number]; // [60, 200] = no BPM filter
  energy: number; // 0..1 target
  wave: number; // 0..0.3: energy ups and downs along the set, and the tolerance around the energy target
  valence: number; // 0 dark .. 1 bright
  vocals: Vocals;
  durationMin: number; // 30..720
  cutStyle: CutStyle;
}

export const DEFAULT_SPEC: SetSpec = {
  name: "Νέο set",
  bpm: [...TEMPO_LIMITS],
  energy: 0.6,
  wave: 0.1,
  valence: 0.5,
  vocals: "any",
  durationMin: 60,
  cutStyle: "full", // whole tracks: Spotify Mix chooses the transition points
};

const outside = (v: number, lo: number, hi: number) => !(v >= lo && v <= hi);

export function validateSpec(s: SetSpec): string[] {
  const errors: string[] = [];
  const [lo, hi] = TEMPO_LIMITS;
  if (s.name.trim() === "") errors.push("Δώσε όνομα στο set.");
  if (s.bpm[0] > s.bpm[1]) errors.push("Το ελάχιστο BPM είναι μεγαλύτερο από το μέγιστο.");
  if (outside(s.bpm[0], lo, hi) || outside(s.bpm[1], lo, hi)) errors.push(`Το BPM πρέπει να είναι ανάμεσα σε ${lo} και ${hi}.`);
  if (outside(s.energy, 0, 1)) errors.push("Η ενέργεια πρέπει να είναι από 0 έως 1.");
  if (outside(s.valence, 0, 1)) errors.push("Το σκοτεινό/φωτεινό πρέπει να είναι από 0 έως 1.");
  if (outside(s.wave, 0, 0.3)) errors.push("Τα κύματα πρέπει να είναι από 0 έως 0,3.");
  if (outside(s.durationMin, 30, 720)) errors.push("Η διάρκεια πρέπει να είναι από 30 έως 720 λεπτά.");
  return errors;
}
