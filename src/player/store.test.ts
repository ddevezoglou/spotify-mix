// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adjustCorrection,
  findResumable,
  listSessions,
  loadCorrections,
  loadSession,
  saveSession,
  unexportedCount,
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

  it("keeps 30 and drops an ended one before the active one", () => {
    saveSession(session("active", { startedAt: 1, status: "active" }));
    for (let i = 2; i <= 30; i++) saveSession(session(`s${i}`, { startedAt: i, status: "active" }));
    saveSession(session("old-ended", { startedAt: 2.5, status: "ended" }));
    const all = listSessions();
    expect(all).toHaveLength(30);
    expect(all.find((s) => s.id === "old-ended")).toBeUndefined();
    expect(all.find((s) => s.id === "active")).toBeDefined();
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
