import { describe, expect, it } from "vitest";
import type { SavedSet } from "../data/sets";
import {
  RULES,
  addCorrectionEvent,
  addError,
  addTransition,
  buildExport,
  endSession,
  exportFilename,
  newSession,
  setPosition,
  timingStats,
  updateTransition,
  voteLast,
  type TransitionTiming,
} from "./feedback";

const set = { id: "set1", spec: { name: "My set" } } as unknown as SavedSet;

const timing = (index: number, over: Partial<TransitionTiming> = {}): TransitionTiming => ({
  index,
  fromId: `t${index - 1}`,
  toId: `t${index}`,
  plannedEndSec: 100,
  actualOutSec: 100,
  plannedStartSec: 10,
  actualInSec: 10,
  gapMs: 100,
  skipped: false,
  interrupted: false,
  ...over,
});

describe("session model", () => {
  it("newSession starts active and empty", () => {
    const s = newSession(set, "s1", 5);
    expect(s).toMatchObject({ id: "s1", setId: "set1", setName: "My set", startedAt: 5, endedAt: null, status: "active", currentIndex: 0, exportedAt: null });
    expect(s.transitions).toEqual([]);
  });

  it("addTransition does not mutate and fills defaults", () => {
    const s = newSession(set, "s1", 0);
    const s2 = addTransition(s, timing(1), 9);
    expect(s.transitions).toHaveLength(0);
    expect(s2.transitions[0]).toMatchObject({ at: 9, vote: null, reasons: [], comment: "" });
  });

  it("voteLast changes only the last transition and replaces the vote", () => {
    let s = newSession(set, "s1", 0);
    expect(voteLast(s, "up")).toEqual(s);
    s = addTransition(addTransition(s, timing(1), 1), timing(2), 2);
    s = voteLast(s, "up");
    s = voteLast(s, "down");
    expect(s.transitions[0].vote).toBeNull();
    expect(s.transitions[1].vote).toBe("down");
  });

  it("updateTransition patches only the transition at that array position", () => {
    let s = newSession(set, "s1", 0);
    for (const i of [1, 2, 3, 4]) s = addTransition(s, timing(i), i);
    const s2 = updateTransition(s, 2, { reasons: ["in-early", "bad-order"], comment: "x" });
    expect(s2.transitions.map((t) => t.comment)).toEqual(["", "", "x", ""]);
    expect(s2.transitions[2].reasons).toEqual(["in-early", "bad-order"]);
    expect(s.transitions[2].comment).toBe("");
  });

  it("updateTransition tells apart two transitions into the same set index (jump back)", () => {
    let s = newSession(set, "s1", 0);
    for (const i of [1, 2, 1, 2]) s = addTransition(s, timing(i), i);
    const s2 = updateTransition(s, 1, { comment: "only this one" });
    expect(s2.transitions.map((t) => t.comment)).toEqual(["", "only this one", "", ""]);
  });

  it("every change clears the export mark", () => {
    const exported = { ...addTransition(newSession(set, "s1", 0), timing(1), 1), exportedAt: 77 };
    const changes = [
      addTransition(exported, timing(2), 2),
      voteLast(exported, "up"),
      updateTransition(exported, 0, { comment: "later" }),
      addCorrectionEvent(exported, { at: 1, trackId: "a", point: "end", fromPhrases: 0, toPhrases: -1 }),
      addError(exported, "boom", 3),
      setPosition(exported, 4),
      endSession(exported, 5),
    ];
    for (const c of changes) expect(c.exportedAt).toBeNull();
  });

  it("addCorrectionEvent, addError, setPosition, endSession", () => {
    let s = newSession(set, "s1", 0);
    s = addCorrectionEvent(s, { at: 1, trackId: "a", point: "start", fromPhrases: 0, toPhrases: 1 });
    s = addError(s, "boom", 2);
    s = setPosition(s, 7);
    s = endSession(s, 50);
    expect(s.corrections).toHaveLength(1);
    expect(s.errors).toEqual([{ at: 2, message: "boom" }]);
    expect(s.currentIndex).toBe(7);
    expect(s).toMatchObject({ status: "ended", endedAt: 50 });
  });
});

describe("timingStats", () => {
  const rec = (outErrMs: number, gapMs: number | null, over: object = {}) => ({
    ...timing(1, { actualOutSec: 100 + outErrMs / 1000, gapMs }),
    at: 0,
    vote: null,
    reasons: [],
    comment: "",
    ...over,
  });

  it("computes stats and ignores skipped", () => {
    const st = timingStats([rec(100, 150), rec(-200, 250), rec(400, 500), rec(9000, 9000, { skipped: true })]);
    expect(st.count).toBe(3);
    expect(st.outErrMsMax).toBeCloseTo(400);
    expect(st.gapMsMax).toBe(500);
    expect(st.gapMsP50).toBe(250);
    expect(st.outErrMsP50).toBeCloseTo(100);
    expect(st.withinTarget).toBe(2);
  });

  it("returns nulls when empty", () => {
    expect(timingStats([])).toEqual({ count: 0, outErrMsP50: null, outErrMsMax: null, gapMsP50: null, gapMsMax: null, withinTarget: 0 });
  });
});

describe("export", () => {
  it("buildExport finds sets by setId", () => {
    const a = newSession(set, "s1", 0);
    const b = { ...newSession(set, "s2", 0), setId: "gone" };
    const ex = buildExport([a, b], [set], { x: { startPhrases: 1, endPhrases: 0 } }, 123);
    expect(ex.schemaVersion).toBe(1);
    expect(ex.exportedAt).toBe(123);
    expect(ex.rules.gridBars).toBe(16);
    expect(ex.rules.minSegmentBars).toBe(64);
    expect(ex.sessions[0].set).toBe(set);
    expect(ex.sessions[1].set).toBeNull();
    expect(ex.sessions[0].stats.count).toBe(0);
    expect(RULES.version).toBe("rules-1");
  });

  it("exportFilename uses local date", () => {
    expect(exportFilename(new Date(2026, 11, 12, 23, 30))).toBe("spotify-mix-feedback-2026-12-12.json");
  });
});
