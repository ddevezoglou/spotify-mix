import { describe, expect, it } from "vitest";
import type { SavedSet } from "../data/sets";
import type { PlayItem } from "./cues";
import { buildRows, replayPair, isOutOfTarget, outErrorMs, toggleReason, uniqueSetIds, voteCounts } from "./review";
import type { Session, TransitionRecord } from "./store";

const tr = (p: Partial<TransitionRecord> = {}): TransitionRecord => ({
  index: 1, fromId: "a", toId: "b", plannedEndSec: 100, actualOutSec: 100, plannedStartSec: 10, actualInSec: 10,
  gapMs: 100, at: 0, skipped: false, interrupted: false, vote: null, reasons: [], comment: "", ...p,
});
const sess = (ts: TransitionRecord[], setId = "s1"): Session => ({
  id: "x", setId, setName: "n", startedAt: 0, endedAt: null, status: "ended", currentIndex: 0,
  transitions: ts, corrections: [], errors: [], exportedAt: null,
});

describe("review helpers", () => {
  it("out error in ms", () => {
    expect(outErrorMs(tr({ actualOutSec: 100.4 }))).toBe(400);
    expect(outErrorMs(tr({ actualOutSec: null }))).toBeNull();
  });
  it("flags out of target by out error or gap", () => {
    expect(isOutOfTarget(tr())).toBe(false);
    expect(isOutOfTarget(tr({ actualOutSec: 100.25 }))).toBe(false);
    expect(isOutOfTarget(tr({ actualOutSec: 100.26 }))).toBe(true);
    expect(isOutOfTarget(tr({ actualOutSec: 99.5 }))).toBe(true);
    expect(isOutOfTarget(tr({ gapMs: 300 }))).toBe(true);
    expect(isOutOfTarget(tr({ gapMs: 299 }))).toBe(false);
    expect(isOutOfTarget(tr({ gapMs: 900, skipped: true }))).toBe(false);
  });
  it("builds rows with item lookup", () => {
    const set = { items: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } as unknown as SavedSet;
    const rows = buildRows(sess([tr(), tr({ toId: "zz" })]), set);
    expect(rows[0].from?.name).toBe("A");
    expect(rows[1].to).toBeNull();
    expect(buildRows(sess([tr()]), null)[0].from).toBeNull();
  });
  it("toggles reasons", () => {
    expect(toggleReason([], "other")).toEqual(["other"]);
    expect(toggleReason(["other", "bad-order"], "other")).toEqual(["bad-order"]);
  });
  it("unique set ids and vote counts", () => {
    expect(uniqueSetIds([sess([], "a"), sess([], "b"), sess([], "a")])).toEqual(["a", "b"]);
    expect(voteCounts(sess([tr({ vote: "up" }), tr({ vote: "down" }), tr({ vote: "up" }), tr()]))).toEqual({ up: 2, down: 1 });
  });
  it("replay pair windows", () => {
    const mk = (s: number, e: number) => ({ id: "x", segment: { startSec: s, endSec: e } }) as unknown as PlayItem;
    const [a, b] = replayPair(mk(10, 100), mk(20, 200));
    expect(a.segment).toEqual({ startSec: 85, endSec: 100 });
    expect(b.segment).toEqual({ startSec: 20, endSec: 35 });
    expect(replayPair(mk(0, 5), mk(0, 50))[0].segment.startSec).toBe(0);
  });
});
