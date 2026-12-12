import { describe, expect, it } from "vitest";
import { fitTempo, tempoCenter, toCamelot, barSeconds, planSegment } from "./music";

describe("tempoCenter", () => {
  it("is the median of the readings folded into 70–180", () => {
    expect(tempoCenter([124, 62, 248, 126, null])).toBe(124);
    expect(tempoCenter([100, 96, 104])).toBe(100);
    expect(tempoCenter([174, 172, 87])).toBe(172);
  });
  it("is null without readings", () => {
    expect(tempoCenter([null, 0])).toBeNull();
  });
});

describe("fitTempo", () => {
  it("keeps a reading that is already near the playlist centre", () => {
    expect(fitTempo(128, 124)).toBe(128);
    expect(fitTempo(98, 100)).toBe(98);
  });
  it("doubles half-time and halves double-time readings towards the centre", () => {
    expect(fitTempo(62, 124)).toBe(124);
    expect(fitTempo(256, 124)).toBe(128);
    expect(fitTempo(87, 174)).toBe(174);
  });
  it("works for any genre's tempo, not only house", () => {
    expect(fitTempo(100, 100)).toBe(100);
    expect(fitTempo(174, 174)).toBe(174);
    expect(fitTempo(75, 80)).toBe(75);
  });
  it("keeps a genuine off-centre tempo instead of jumping an octave", () => {
    expect(fitTempo(90, 130)).toBe(90);
    expect(fitTempo(100, 128)).toBe(100);
  });
  it("respects the 60–200 limits", () => {
    expect(fitTempo(200, 100)).toBe(100);
    expect(fitTempo(20, 120)).toBeNull();
    expect(fitTempo(500, 120)).toBeNull();
  });
  it("uses a single reading as the centre", () => {
    expect(tempoCenter([62])).toBe(124);
  });
  it("folds into 70–180 when there is no centre", () => {
    expect(fitTempo(60, null)).toBe(120);
    expect(fitTempo(196, null)).toBe(98);
  });
  it("returns null for a missing tempo", () => {
    expect(fitTempo(0, 120)).toBeNull();
    expect(fitTempo(null, 120)).toBeNull();
    expect(fitTempo(undefined, null)).toBeNull();
  });
});

describe("toCamelot", () => {
  it("maps A minor to 8A and C major to 8B", () => {
    expect(toCamelot(9, 0)).toBe("8A");
    expect(toCamelot(0, 1)).toBe("8B");
  });
  it("maps G major to 9B and F minor to 4A", () => {
    expect(toCamelot(7, 1)).toBe("9B");
    expect(toCamelot(5, 0)).toBe("4A");
  });
  it("returns null for unknown key", () => {
    expect(toCamelot(-1, 1)).toBeNull();
  });
});

describe("planSegment", () => {
  const bpm = 128;
  const bar = barSeconds(bpm); // 1.875s

  it("full mode plays the whole track", () => {
    expect(planSegment({ durationSec: 400, bpm, mode: "full" })).toEqual({ startSec: 0, endSec: 400 });
  });

  it("fast mode cuts ~2 minutes aligned to 16-bar boundaries", () => {
    const s = planSegment({ durationSec: 420, bpm, mode: "fast" });
    expect((s.startSec / bar) % 16).toBeCloseTo(0);
    expect((s.endSec - s.startSec) / bar).toBe(64); // 64 bars = 2:00 at 128 BPM
    expect(s.endSec).toBeLessThanOrEqual(420);
  });

  it("drop of a long track starts around the middle", () => {
    const s = planSegment({ durationSec: 420, bpm, mode: "fast" });
    expect(s.startSec).toBeGreaterThan(420 * 0.35);
    expect(s.startSec).toBeLessThan(420 * 0.6);
  });

  it("club mode is longer than fast mode", () => {
    const fast = planSegment({ durationSec: 420, bpm, mode: "fast" });
    const club = planSegment({ durationSec: 420, bpm, mode: "club" });
    expect(club.endSec - club.startSec).toBeGreaterThan(fast.endSec - fast.startSec);
  });

  it("never runs past the end of a short track", () => {
    const s = planSegment({ durationSec: 150, bpm, mode: "club" });
    expect(s.startSec).toBeGreaterThanOrEqual(0);
    expect(s.endSec).toBeLessThanOrEqual(150);
    expect(s.endSec).toBeGreaterThan(s.startSec);
  });

  it("falls back to the whole track without bpm", () => {
    expect(planSegment({ durationSec: 300, bpm: null, mode: "fast" })).toEqual({ startSec: 0, endSec: 300 });
  });
});
