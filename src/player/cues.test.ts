import { describe, expect, it } from "vitest";
import type { SavedSet } from "../data/sets";
import { canCorrect, effectiveSegment, toPlayItems } from "./cues";

// At 120 BPM: bar = 2 s, phrase (16 bars) = 32 s, minimum (64 bars) = 128 s.
describe("effectiveSegment", () => {
  const planned = { startSec: 96, endSec: 320 };

  it("shifts start and end by whole phrases", () => {
    expect(effectiveSegment(planned, 120, 400, "club", { startPhrases: 1, endPhrases: -1 })).toEqual({ startSec: 128, endSec: 288 });
  });

  it("returns the planned segment without a correction", () => {
    expect(effectiveSegment(planned, 120, 400, "club")).toEqual(planned);
  });

  it("clamps the end to the track duration", () => {
    expect(effectiveSegment(planned, 120, 400, "club", { startPhrases: 0, endPhrases: 5 }).endSec).toBe(400);
  });

  it("clamps the start to zero", () => {
    expect(effectiveSegment(planned, 120, 400, "club", { startPhrases: -9, endPhrases: 0 }).startSec).toBe(0);
  });

  it("extends a too-short segment to the minimum without exceeding the duration", () => {
    expect(effectiveSegment(planned, 120, 400, "club", { startPhrases: 4, endPhrases: -4 })).toEqual({ startSec: 224, endSec: 352 });
    expect(effectiveSegment({ startSec: 300, endSec: 380 }, 120, 400, "club", { startPhrases: 0, endPhrases: 0 })).toEqual({ startSec: 272, endSec: 400 });
  });

  it("leaves the plan untouched for unknown bpm or full style", () => {
    const c = { startPhrases: 2, endPhrases: 2 };
    expect(effectiveSegment(planned, null, 400, "club", c)).toEqual(planned);
    expect(effectiveSegment(planned, 120, 400, "full", c)).toEqual(planned);
  });
});

describe("canCorrect", () => {
  it("needs a bpm and a cutting style", () => {
    expect(canCorrect(null, "club")).toBe(false);
    expect(canCorrect(124, "full")).toBe(false);
    expect(canCorrect(124, "fast")).toBe(true);
  });
});

describe("toPlayItems", () => {
  const item = (id: string, durationSec?: number) => ({
    id, uri: `spotify:track:${id}`, name: id, artists: "A", bpm: 120, camelot: "8A", energy: 0.5,
    segment: { startSec: 96, endSec: 320 }, role: "bridge" as const, durationSec,
  });
  const set = { spec: { cutStyle: "club" }, items: [item("a", 400), item("b")] } as unknown as SavedSet;

  it("applies corrections by id and keeps the planned segment", () => {
    const [a, b] = toPlayItems(set, { a: { startPhrases: 1, endPhrases: -1 } });
    expect(a.segment).toEqual({ startSec: 128, endSec: 288 });
    expect(a.planned).toEqual({ startSec: 96, endSec: 320 });
    expect(a.durationSec).toBe(400);
    expect(b.segment).toEqual(b.planned);
  });

  it("falls back to the planned end when duration is missing", () => {
    expect(toPlayItems(set, {})[1].durationSec).toBe(320);
  });
});
