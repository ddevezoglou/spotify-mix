// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adjustCorrection,
  endOtherActive,
  findResumable,
  listSessions,
  loadCorrections,
  loadSession,
  saveSession,
  unexportedCount,
  wouldEvictUnexported,
  type Session,
} from "./store";

function session(id: string, over: Partial<Session> = {}): Session {
  return {
    id,
    setId: "set1",
    setName: "Set",
    startedAt: 1000,
    endedAt: null,
    status: "ended",
    currentIndex: 0,
    transitions: [],
    corrections: [],
    errors: [],
    exportedAt: null,
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe("corrections", () => {
  it("adjusts and persists a point", () => {
    expect(adjustCorrection("t1", "end", -1)).toEqual({ ok: true, from: 0, to: -1 });
    expect(adjustCorrection("t1", "end", -1)).toEqual({ ok: true, from: -1, to: -2 });
    expect(loadCorrections().t1).toEqual({ startPhrases: 0, endPhrases: -2 });
  });

  it("reports failure when the write throws", () => {
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      expect(adjustCorrection("t1", "start", 1).ok).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(loadCorrections().t1).toBeUndefined();
  });
});

describe("sessions", () => {
  it("endOtherActive leaves one active session", () => {
    saveSession(session("a", { status: "active", startedAt: 1 }));
    saveSession(session("b", { status: "active", startedAt: 2 }));
    saveSession(session("c", { status: "active", startedAt: 3 }));
    endOtherActive("c", 99);
    expect(listSessions().filter((s) => s.status === "active").map((s) => s.id)).toEqual(["c"]);
    expect(loadSession("a")?.endedAt).toBe(99);
  });

  it("round-trips a session", () => {
    const s = session("a", { startedAt: 5 });
    expect(saveSession(s)).toBe(true);
    expect(loadSession("a")).toEqual(s);
    expect(loadSession("nope")).toBeNull();
  });

  it("upserts by id and lists newest first", () => {
    saveSession(session("a", { startedAt: 1 }));
    saveSession(session("b", { startedAt: 2 }));
    saveSession(session("a", { startedAt: 1, currentIndex: 4 }));
    expect(listSessions().map((s) => s.id)).toEqual(["b", "a"]);
    expect(loadSession("a")?.currentIndex).toBe(4);
  });

  it("keeps 30 and drops a stored ended session before active ones", () => {
    saveSession(session("old-ended", { startedAt: 2, status: "ended" }));
    saveSession(session("active", { startedAt: 1, status: "active" }));
    for (let i = 3; i <= 30; i++) saveSession(session(`s${i}`, { startedAt: i, status: "active" }));
    expect(listSessions()).toHaveLength(30);
    expect(saveSession(session("new", { startedAt: 100, status: "active" }))).toBe(true);
    const ids = listSessions().map((s) => s.id);
    expect(ids).toHaveLength(30);
    expect(ids).not.toContain("old-ended");
    expect(ids).toContain("new");
    expect(ids).toContain("active");
  });

  it("never evicts the session being saved", () => {
    for (let i = 10; i < 40; i++) saveSession(session(`a${i}`, { startedAt: i, status: "active" }));
    expect(saveSession(session("old-ended", { startedAt: 1, status: "ended" }))).toBe(true);
    const ids = listSessions().map((s) => s.id);
    expect(ids).toHaveLength(30);
    expect(ids).toContain("old-ended");
    expect(ids).not.toContain("a10");
  });

  it("drops an exported session first", () => {
    for (let i = 1; i <= 30; i++) saveSession(session(`s${i}`, { startedAt: i, status: "active" }));
    saveSession(session("s20", { startedAt: 20, status: "active", exportedAt: 99 }));
    saveSession(session("new", { startedAt: 100, status: "active" }));
    const ids = listSessions().map((s) => s.id);
    expect(ids).toHaveLength(30);
    expect(ids).not.toContain("s20");
    expect(ids).toContain("s1");
  });

  it("wouldEvictUnexported: only when a new session would push out an unexported one", () => {
    expect(wouldEvictUnexported()).toBe(false);
    for (let i = 1; i <= 29; i++) saveSession(session(`s${i}`, { startedAt: i }));
    expect(wouldEvictUnexported()).toBe(false); // 29 + 1 fits
    saveSession(session("s30", { startedAt: 30 }));
    expect(wouldEvictUnexported()).toBe(true); // s1 (ended, unexported) would go
    saveSession(session("s1", { startedAt: 1, exportedAt: 99 }));
    expect(wouldEvictUnexported()).toBe(false); // the oldest, s1, is exported now
  });

  it("findResumable returns the newest active, else null", () => {
    saveSession(session("a", { startedAt: 1, status: "active" }));
    saveSession(session("b", { startedAt: 2, status: "active" }));
    saveSession(session("c", { startedAt: 3, status: "ended" }));
    expect(findResumable()?.id).toBe("b");
    localStorage.clear();
    saveSession(session("c", { status: "ended" }));
    expect(findResumable()).toBeNull();
  });

  it("counts unexported sessions", () => {
    saveSession(session("a"));
    saveSession(session("b", { exportedAt: 5 }));
    expect(unexportedCount()).toBe(1);
  });

  it("returns false when the write throws", () => {
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      expect(saveSession(session("a"))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("survives broken JSON", () => {
    localStorage.setItem("sm.sessions.v1", "{not json");
    localStorage.setItem("sm.corrections.v1", "{not json");
    expect(listSessions()).toEqual([]);
    expect(loadCorrections()).toEqual({});
  });
});

describe("fade settings", () => {
  it("defaults to the feedback defaults and round-trips", async () => {
    const { loadFade, saveFade } = await import("./store");
    const { FADE_IN_MS, FADE_OUT_MS } = await import("./feedback");
    expect(loadFade()).toEqual({ outMs: FADE_OUT_MS, inMs: FADE_IN_MS });
    expect(saveFade({ outMs: 4000, inMs: 1500 })).toBe(true);
    expect(loadFade()).toEqual({ outMs: 4000, inMs: 1500 });
  });
  it("falls back to the defaults on broken or out-of-range data", async () => {
    const { loadFade } = await import("./store");
    const { FADE_IN_MS, FADE_OUT_MS } = await import("./feedback");
    localStorage.setItem("sm.fade.v1", "{oops");
    expect(loadFade()).toEqual({ outMs: FADE_OUT_MS, inMs: FADE_IN_MS });
    localStorage.setItem("sm.fade.v1", JSON.stringify({ outMs: -5, inMs: "x" }));
    expect(loadFade()).toEqual({ outMs: FADE_OUT_MS, inMs: FADE_IN_MS });
  });
});
