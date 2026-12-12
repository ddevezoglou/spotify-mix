import { describe, expect, it } from "vitest";
import { DEFAULT_SPEC, validateSpec, type SetSpec } from "./spec";

const bad = (p: Partial<SetSpec>) => validateSpec({ ...DEFAULT_SPEC, ...p });

describe("validateSpec", () => {
  it("accepts the default spec", () => expect(validateSpec(DEFAULT_SPEC)).toEqual([]));
  it("requires a non-empty trimmed name", () => {
    expect(bad({ name: "" })).toContain("Δώσε όνομα στο set.");
    expect(bad({ name: "   " })).toContain("Δώσε όνομα στο set.");
    expect(bad({ name: " Friday " })).toEqual([]);
  });
  it("accepts any genre's tempo between 60 and 200", () => {
    expect(bad({ bpm: [90, 110] })).toEqual([]);
    expect(bad({ bpm: [170, 178] })).toEqual([]);
  });
  it("rejects bpm outside 60..200", () => {
    expect(bad({ bpm: [50, 120] }).length).toBeGreaterThan(0);
    expect(bad({ bpm: [120, 210] }).length).toBeGreaterThan(0);
  });
  it("defaults to no BPM filter", () => expect(DEFAULT_SPEC.bpm).toEqual([60, 200]));
  it("defaults to whole tracks, for Spotify Mix", () => expect(DEFAULT_SPEC.cutStyle).toBe("full"));
  it("rejects min > max bpm", () => expect(bad({ bpm: [130, 120] }).length).toBeGreaterThan(0));
  it("rejects energy/valence outside 0..1", () => {
    expect(bad({ energy: 1.1 }).length).toBeGreaterThan(0);
    expect(bad({ valence: -0.1 }).length).toBeGreaterThan(0);
  });
  it("rejects wave outside 0..0.3", () => expect(bad({ wave: 0.4 }).length).toBeGreaterThan(0));
  it("defaults the waves to 0.1", () => expect(DEFAULT_SPEC.wave).toBe(0.1));
  it("rejects duration outside 30..720", () => {
    expect(bad({ durationMin: 10 }).length).toBeGreaterThan(0);
    expect(bad({ durationMin: 800 }).length).toBeGreaterThan(0);
  });
});
