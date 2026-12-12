import { describe, expect, it } from "vitest";
import { describeTransition } from "./transitions";

const t = (bpm: number | null, camelot: string | null) => ({ features: { bpm, camelot } });

describe("describeTransition", () => {
  it("is smooth with close BPM and a compatible key", () => {
    expect(describeTransition(t(124, "8A"), t(126, "9A"))).toEqual({ bpmDeltaPct: 2, keyOk: true, smooth: true });
    expect(describeTransition(t(124, "8A"), t(124, "8B"))).toMatchObject({ keyOk: true, smooth: true });
  });
  it("flags a BPM jump above 4%", () => {
    expect(describeTransition(t(120, "8A"), t(128, "8A"))).toMatchObject({ bpmDeltaPct: 7, smooth: false });
  });
  it("flags a clashing key", () => {
    expect(describeTransition(t(124, "8A"), t(124, "3B"))).toMatchObject({ keyOk: false, smooth: false });
  });
  it("is unknown, not a clash, when data is missing", () => {
    expect(describeTransition(t(null, "8A"), t(124, null))).toEqual({ bpmDeltaPct: null, keyOk: null, smooth: true });
  });
});
