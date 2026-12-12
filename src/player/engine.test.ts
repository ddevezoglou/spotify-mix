import { describe, expect, it } from "vitest";
import type { PlayItem } from "./cues";
import { runSet, type EngineOptions } from "./engine";
import { FADE_IN_MS, FADE_OUT_MS, type TransitionTiming } from "./feedback";
import { FakeClock, FakeDriver, type FakeDriverOptions } from "./fakes";

const item = (id: string, startSec: number, endSec: number, durationSec = 300): PlayItem => ({
  id,
  uri: `spotify:track:${id}`,
  name: id,
  artists: "Artist",
  bpm: 124,
  camelot: "8A",
  energy: 0.7,
  durationSec,
  planned: { startSec, endSec },
  segment: { startSec, endSec },
});

const A = item("A", 10, 40);
const B = item("B", 20, 50);
const C = item("C", 30, 60);

function setup(items: PlayItem[], driverOpts: Partial<FakeDriverOptions> = {}, extra: Partial<EngineOptions> = {}) {
  const clock = new FakeClock();
  const driver = new FakeDriver(clock, { latencyMs: 200, ...driverOpts });
  const ev = {
    tracks: [] as number[],
    transitions: [] as TransitionTiming[],
    errors: [] as string[],
    desyncs: [] as [string, number | null][],
    stalls: [] as number[],
    pausedChanges: [] as boolean[],
    ended: false,
  };
  const ctl = runSet(driver, items, {
    volume: 0.8,
    fadeOutMs: FADE_OUT_MS,
    fadeInMs: FADE_IN_MS,
    clock,
    onTrack: (i) => ev.tracks.push(i),
    onTransition: (t) => ev.transitions.push(t),
    onError: (m) => ev.errors.push(m),
    onDesync: (k, i) => ev.desyncs.push([k, i]),
    onEnd: () => (ev.ended = true),
    onStall: (i) => ev.stalls.push(i),
    onPausedChange: (p) => ev.pausedChanges.push(p),
    ...extra,
  });
  return { clock, driver, ctl, ev };
}

/** Last volume the device had when `uri` first became audible. */
function volumeWhenAudible(driver: FakeDriver, uri: string): number {
  const at = driver.log.findIndex((e) => e.kind === "audible" && e.uri === uri);
  expect(at).toBeGreaterThan(-1);
  const vols = driver.log.slice(0, at).filter((e) => e.kind === "volume");
  return vols.length ? (vols[vols.length - 1] as { v: number }).v : 1;
}

/** Position of `p` (ms) when its volume was first set to 0 while it played. */
function silencedAt(driver: FakeDriver, p: PlayItem): number {
  const e = driver.log.find((x) => x.kind === "volume" && x.v === 0 && x.uri === p.uri && x.positionMs > p.segment.startSec * 1000);
  expect(e).toBeDefined();
  return (e as { positionMs: number }).positionMs;
}

const playingAt = (driver: FakeDriver, p: PlayItem, ms: number) => () => {
  const s = driver.snapshot();
  return s?.uri === p.uri && s.positionMs >= ms;
};

describe("runSet", () => {
  it("plays each item from its start", async () => {
    const { clock, driver, ev } = setup([A, B]);
    await clock.run();
    expect(driver.plays).toEqual([
      { uri: A.uri, positionMs: 10000 },
      { uri: B.uri, positionMs: 20000 },
    ]);
    expect(ev.tracks).toEqual([0, 1]);
    expect(ev.ended).toBe(true);
  });

  it("never overlaps", async () => {
    const { clock, driver } = setup([A, B]);
    await clock.run();
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(silencedAt(driver, A) - 40000)).toBeLessThanOrEqual(250);
  });

  it("a long fade-out is audible: half volume halfway through, 0 at the cut", async () => {
    const { clock, driver } = setup([A, B], {}, { fadeOutMs: 3000, fadeInMs: 1000 });
    await clock.run();
    const aVols = driver.log.filter((e) => e.kind === "volume" && e.uri === A.uri) as { v: number; positionMs: number }[];
    const at = (ms: number) => aVols.filter((e) => e.positionMs <= ms).pop()!.v;
    expect(at(37000)).toBeGreaterThan(0.7); // before the fade starts
    expect(at(38500)).toBeGreaterThan(0.3);
    expect(at(38500)).toBeLessThan(0.5);
    expect(Math.abs(silencedAt(driver, A) - 40000)).toBeLessThanOrEqual(250);
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
  });

  it("fades the next track in over fadeInMs", async () => {
    const { clock, driver } = setup([A, B], {}, { fadeOutMs: 3000, fadeInMs: 1000 });
    await clock.run();
    const bVols = driver.log.filter((e) => e.kind === "volume" && e.uri === B.uri) as { v: number; positionMs: number }[];
    const at = (ms: number) => bVols.filter((e) => e.positionMs <= ms).pop()!.v;
    expect(at(20500)).toBeGreaterThan(0.2);
    expect(at(20500)).toBeLessThan(0.6);
    expect(at(21200)).toBeCloseTo(0.8, 2);
  });

  it("setFade changes the fade for the following cuts", async () => {
    const { clock, driver, ctl } = setup([A, B]);
    await clock.run(playingAt(driver, A, 15000));
    ctl.setFade(4000, 1000);
    await clock.run();
    const aVols = driver.log.filter((e) => e.kind === "volume" && e.uri === A.uri) as { v: number; positionMs: number }[];
    const at = (ms: number) => aVols.filter((e) => e.positionMs <= ms).pop()!.v;
    expect(at(38000)).toBeLessThan(0.5); // 2 s before the cut, with a 4 s fade
    expect(at(38000)).toBeGreaterThan(0.3);
  });

  it("reports timing within target", async () => {
    const { clock, ev } = setup([A, B]);
    await clock.run();
    expect(ev.transitions).toHaveLength(1);
    const t = ev.transitions[0];
    expect(t).toMatchObject({ index: 1, fromId: "A", toId: "B", plannedEndSec: 40, plannedStartSec: 20, skipped: false, interrupted: false });
    expect(Math.abs(t.actualOutSec! - 40)).toBeLessThanOrEqual(0.25);
    expect(t.gapMs).not.toBeNull();
    expect(t.gapMs!).toBeLessThan(300);
    expect(Math.abs(t.actualInSec! - 20)).toBeLessThanOrEqual(0.05);
  });

  it("adapts to slow devices", async () => {
    const { clock, driver, ctl, ev } = setup([A, B, C], { latencyMs: 600 });
    await clock.run();
    expect(ev.transitions).toHaveLength(2);
    expect(ev.transitions[1].gapMs!).toBeLessThan(300);
    expect(ctl.latencyMs).toBe(600);
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(volumeWhenAudible(driver, C.uri)).toBeLessThanOrEqual(0.01);
  });

  it("setEnd applies to the current track", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 15000));
    ctl.setEnd(0, 30);
    await clock.run();
    expect(Math.abs(silencedAt(driver, A) - 30000)).toBeLessThanOrEqual(250);
    expect(ev.transitions[0].plannedEndSec).toBe(30);
    expect(Math.abs(ev.transitions[0].actualOutSec! - 30)).toBeLessThanOrEqual(0.25);
  });

  it("moves on when a track ends early", async () => {
    const { clock, driver, ev } = setup([A, B], { endAtSec: { [A.uri]: 35 } });
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(driver.log.some((e) => e.kind === "audible" && e.uri === B.uri)).toBe(true);
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(ev.ended).toBe(true);
  });

  it("jumps when the user picks another set track", async () => {
    const { clock, driver, ev } = setup([A, B, C]);
    await clock.run(playingAt(driver, A, 20000));
    driver.userPlay(C.uri, 30000);
    await clock.run();
    expect(ev.desyncs).toEqual([["jumped", 2]]);
    expect(ev.tracks).toEqual([0, 2]);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri]);
    expect(ev.transitions).toHaveLength(1);
    expect(ev.transitions[0]).toMatchObject({ index: 2, fromId: "A", toId: "C", interrupted: true });
    expect(Math.abs(silencedAt(driver, C) - 60000)).toBeLessThanOrEqual(250);
    expect(ev.ended).toBe(true);
  });

  it("stops on a foreign track", async () => {
    const { clock, driver, ev } = setup([A, B, C]);
    await clock.run(playingAt(driver, A, 20000));
    driver.userPlay("spotify:track:other", 0);
    const mark = driver.log.length;
    await clock.run();
    expect(ev.desyncs).toEqual([["foreign", null]]);
    const after = driver.log.slice(mark).filter((e) => e.kind === "play" || e.kind === "volume");
    expect(after.map((e) => [e.kind, (e as { v?: number }).v])).toEqual([["volume", 0.8]]);
    expect(driver.volume).toBe(0.8);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri]);
    expect(ev.ended).toBe(false);
  });

  it("retries a failed play once, then skips", async () => {
    const { clock, driver, ev } = setup([A, B, C], { failPlays: { [B.uri]: 2 } });
    await clock.run();
    expect(driver.plays.filter((p) => p.uri === B.uri)).toHaveLength(2);
    expect(ev.errors).toHaveLength(1);
    expect(driver.plays.at(-1)).toEqual({ uri: C.uri, positionMs: 30000 });
    expect(volumeWhenAudible(driver, C.uri)).toBeLessThanOrEqual(0.01);
    expect(ev.transitions).toHaveLength(1);
    expect(ev.transitions[0]).toMatchObject({ index: 2, fromId: "A", toId: "C" });
    expect(ev.ended).toBe(true);
  });

  it("skip records a skipped transition", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    ctl.skip();
    await clock.run();
    expect(ev.transitions).toHaveLength(1);
    const t = ev.transitions[0];
    expect(t).toMatchObject({ index: 1, fromId: "A", toId: "B", skipped: true });
    expect(t.actualOutSec!).toBeGreaterThanOrEqual(20.1);
    expect(t.actualOutSec!).toBeLessThanOrEqual(20.3); // skip lands on the next tick (≤ 100 ms) + 150 ms fade
    expect(driver.plays.at(-1)).toEqual({ uri: B.uri, positionMs: 20000 });
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
  });

  it("pause freezes the cut logic", async () => {
    const { clock, driver, ctl } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    await ctl.pause();
    const before = driver.log.length;
    await clock.advanceTo(clock.now() + 10000);
    expect(driver.snapshot()).toMatchObject({ uri: A.uri, paused: true });
    expect(driver.log.slice(before).filter((e) => e.kind !== "pause")).toEqual([]);
    await ctl.resume();
    await clock.run();
    expect(Math.abs(silencedAt(driver, A) - 40000)).toBeLessThanOrEqual(250);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
  });

  it("stop ends playback without further tracks", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    ctl.stop();
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri]);
    expect(driver.snapshot()).toMatchObject({ uri: A.uri, paused: true });
    expect(driver.volume).toBe(0.8);
    expect(ev.ended).toBe(false);
  });

  it("stop while the next track loads leaves the device paused", async () => {
    const { clock, driver, ctl, ev } = setup([A, B], { latencyMs: 600 });
    await clock.run(() => driver.plays.length === 2);
    ctl.stop();
    await clock.run();
    expect(driver.log.some((e) => e.kind === "audible" && e.uri === B.uri)).toBe(true); // it still landed
    expect(driver.snapshot()).toMatchObject({ uri: B.uri, paused: true });
    expect(driver.volume).toBe(0.8);
    expect(ev.ended).toBe(false);
  });

  it("cuts a track whose end cue is its natural end like any other cut", async () => {
    const full = item("F", 0, 40, 40);
    const { clock, driver, ev } = setup([full, B], { endAtSec: { [full.uri]: 40 } });
    await clock.run();
    expect(Math.abs(silencedAt(driver, full) - 40000)).toBeLessThanOrEqual(250);
    const step = (0.8 * 20) / FADE_OUT_MS;
    const vols = driver.log.filter((e) => e.kind === "volume").map((e) => (e as { v: number }).v);
    for (let k = 1; k < vols.length; k++) expect(vols[k - 1] - vols[k]).toBeLessThanOrEqual(step + 1e-9);
    expect(ev.transitions[0].gapMs!).toBeLessThan(300);
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(ev.ended).toBe(true);
  });

  it("never races a load it gave up on", async () => {
    // B's play hangs 9 s: the engine gives up after 8 s, but B still lands later.
    const { clock, driver, ev } = setup([A, B, C], { slowPlays: { [B.uri]: 9000 } });
    await clock.run();
    expect(ev.errors).toHaveLength(1);
    expect(ev.desyncs).toEqual([]);
    const bLand = driver.log.findIndex((e) => e.kind === "audible" && e.uri === B.uri);
    const cPlay = driver.log.findIndex((e) => e.kind === "play" && e.uri === C.uri);
    expect(bLand).toBeGreaterThan(-1);
    expect(cPlay).toBeGreaterThan(bLand); // C is sent only after B's request settled
    expect(driver.log.slice(bLand, cPlay).some((e) => e.kind === "pause")).toBe(true); // stale B paused
    expect(driver.plays.filter((p) => p.uri === B.uri)).toHaveLength(1); // no late retry
    expect(ev.transitions).toHaveLength(1);
    expect(ev.transitions[0]).toMatchObject({ fromId: "A", toId: "C" });
    expect(ev.ended).toBe(true);
  });

  it("dead-reckons a short state loss, then stops when it lasts", async () => {
    const { clock, driver, ev } = setup([A, B, C]);
    await clock.run(playingAt(driver, A, 37000));
    driver.stateNull = true; // playback goes on, state() returns null from now on
    await clock.run();
    // Inside the LOST_STATE_MS window the cut still lands on time by dead reckoning...
    expect(Math.abs(silencedAt(driver, A) - 40000)).toBeLessThanOrEqual(250);
    // ...but a state that stays missing means the device is gone: no more plays, volume back.
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(ev.desyncs).toEqual([["lost", null]]);
    expect(driver.volume).toBe(0.8);
    expect(ev.ended).toBe(false);
  });

  it("stops cutting when the device goes inactive (no further plays)", async () => {
    const { clock, driver, ev } = setup([A, B, C]);
    await clock.run(playingAt(driver, A, 15000));
    driver.stateNull = true; // e.g. the user moved playback to a phone
    const mark = driver.log.length;
    await clock.run();
    expect(ev.desyncs).toEqual([["lost", null]]);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri]);
    const after = driver.log.slice(mark).filter((e) => e.kind === "play" || e.kind === "volume");
    expect(after.map((e) => [e.kind, (e as { v?: number }).v])).toEqual([["volume", 0.8]]);
    expect(ev.ended).toBe(false);
  });

  it("does not treat a slow first load as a lost device", async () => {
    const { clock, ev } = setup([A, B], { latencyMs: 6000 });
    await clock.run();
    expect(ev.desyncs).toEqual([]);
    expect(ev.ended).toBe(true);
  });

  it("ramps smoothly when the device is faster than the estimate", async () => {
    const { clock, driver, ctl, ev } = setup([A, B, C], { latencyMs: 600 });
    await clock.run(() => driver.log.some((e) => e.kind === "audible" && e.uri === B.uri));
    driver.latencyMs = 200; // the estimate (600) is now too high: C lands ~400 ms before B's end
    await clock.run();
    expect(ctl.latencyMs).toBe(600);
    const step = (0.8 * 20) / FADE_OUT_MS; // one 20 ms ramp step
    const vols = driver.log.filter((e) => e.kind === "volume").map((e) => (e as { v: number }).v);
    for (let k = 1; k < vols.length; k++) expect(vols[k - 1] - vols[k]).toBeLessThanOrEqual(step + 1e-9);
    // C starts while B is still on its ramp, at no more than the ramp level at that moment.
    const land = driver.log.findIndex((e) => e.kind === "audible" && e.uri === C.uri);
    const lastB = driver.log.slice(0, land).filter((e) => e.kind === "volume" && e.uri === B.uri).at(-1) as {
      t: number;
      v: number;
      positionMs: number;
    };
    const posB = lastB.positionMs + (driver.log[land].t - lastB.t);
    expect(lastB.v).toBeGreaterThan(0.01);
    expect(lastB.v).toBeLessThanOrEqual((0.8 * (50000 - posB)) / FADE_OUT_MS);
    expect(ev.transitions[1].gapMs!).toBeLessThanOrEqual(0);
    expect(ev.ended).toBe(true);
  });

  it("skip while the next track loads completes the transition as a skip", async () => {
    const { clock, driver, ctl, ev } = setup([A, B], { latencyMs: 600 });
    await clock.run(() => driver.plays.length === 2);
    ctl.skip();
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(ev.transitions).toHaveLength(1);
    expect(ev.transitions[0]).toMatchObject({ index: 1, fromId: "A", toId: "B", skipped: true });
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(ev.ended).toBe(true);
  });

  it("pause while the next track loads pauses it once it starts", async () => {
    const { clock, driver, ctl, ev } = setup([A, B], { latencyMs: 600 });
    await clock.run(() => driver.plays.length === 2);
    await ctl.pause();
    await clock.advanceTo(clock.now() + 3000);
    expect(driver.snapshot()).toMatchObject({ uri: B.uri, paused: true });
    const land = driver.log.findIndex((e) => e.kind === "audible" && e.uri === B.uri);
    expect(driver.log.slice(land).some((e) => e.kind === "pause")).toBe(true);
    await ctl.resume();
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(ev.ended).toBe(true);
  });

  it("stops on a foreign track while the next track loads", async () => {
    const { clock, driver, ev } = setup([A, B, C], { latencyMs: 600 });
    await clock.run(() => driver.plays.length === 2);
    driver.userPlay("spotify:track:other", 0);
    const mark = driver.log.length;
    await clock.run();
    expect(ev.desyncs).toEqual([["foreign", null]]);
    const after = driver.log.slice(mark).filter((e) => e.kind === "play" || e.kind === "volume");
    expect(after.map((e) => [e.kind, (e as { v?: number }).v])).toEqual([["volume", 0.8]]);
    expect(driver.volume).toBe(0.8);
    expect(ev.ended).toBe(false);
  });

  it("survives setVolume rejections", async () => {
    const { clock, driver, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    driver.failVolumes = 3;
    await clock.run();
    expect(ev.errors).toHaveLength(1);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(volumeWhenAudible(driver, B.uri)).toBeLessThanOrEqual(0.01);
    expect(ev.ended).toBe(true);
  });

  it("survives a pause rejection", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    driver.failPause = true;
    await expect(ctl.pause()).resolves.toBeUndefined();
    driver.failPause = false;
    await clock.run();
    expect(ev.errors).toHaveLength(1);
    expect(ev.ended).toBe(true);
  });

  it("stalls after 3 consecutive failed starts", async () => {
    const D = item("D", 10, 40);
    const E = item("E", 10, 40);
    const fail = { [B.uri]: 2, [C.uri]: 2, [D.uri]: 2 };
    const { clock, driver, ev } = setup([A, B, C, D, E], { failPlays: fail });
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri, B.uri, C.uri, C.uri, D.uri, D.uri]);
    expect(ev.stalls).toEqual([3]);
    expect(ev.tracks.at(-1)).toBe(3);
    expect(ev.ended).toBe(false);
    expect(ev.errors).toHaveLength(3);
    expect(driver.snapshot()).toMatchObject({ uri: A.uri, paused: true });
    expect(driver.volume).toBe(0.8);
  });

  it("a successful start resets the failure count", async () => {
    const [D, E, F, G] = ["D", "E", "F", "G"].map((id) => item(id, 10, 40));
    const fail = { [B.uri]: 2, [C.uri]: 2, [E.uri]: 2, [F.uri]: 2 };
    const { clock, driver, ev } = setup([A, B, C, D, E, F, G], { failPlays: fail });
    await clock.run();
    expect(ev.stalls).toEqual([]);
    expect(driver.plays.at(-1)?.uri).toBe(G.uri);
    expect(ev.ended).toBe(true);
  });

  it("notices a resume from another app while paused", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    await ctl.pause();
    await clock.advanceTo(clock.now() + 2000);
    driver.userResume();
    await clock.run(undefined, 300_000);
    expect(ev.pausedChanges).toEqual([true, false]);
    expect(Math.abs(silencedAt(driver, A) - 40000)).toBeLessThanOrEqual(250);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(ev.ended).toBe(true);
  });

  it("stops on a foreign track started elsewhere while paused", async () => {
    const { clock, driver, ctl, ev } = setup([A, B]);
    await clock.run(playingAt(driver, A, 20000));
    await ctl.pause();
    await clock.advanceTo(clock.now() + 2000);
    driver.userPlay("spotify:track:other", 0);
    await clock.run(undefined, 300_000);
    expect(ev.desyncs).toEqual([["foreign", null]]);
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri]);
    expect(ev.ended).toBe(false);
  });

  it("follows a set track started elsewhere while paused", async () => {
    const { clock, driver, ctl, ev } = setup([A, B, C]);
    await clock.run(playingAt(driver, A, 20000));
    await ctl.pause();
    await clock.advanceTo(clock.now() + 2000);
    driver.userPlay(C.uri, 30000);
    await clock.run(undefined, 300_000);
    expect(ev.desyncs).toEqual([["jumped", 2]]);
    expect(ev.pausedChanges).toEqual([true, false]);
    expect(Math.abs(silencedAt(driver, C) - 60000)).toBeLessThanOrEqual(250);
    expect(ev.ended).toBe(true);
  });

  it("stop while waiting for an abandoned load leaves the volume restored", async () => {
    // Volume writes fail during A's fade, so the engine's last known volume stays above 0. B's play
    // hangs 9 s: after 8 s the engine gives up and C's start waits for B to settle. Stop then.
    const { clock, driver, ctl, ev } = setup([A, B, C], { slowPlays: { [B.uri]: 9000 } });
    await clock.run(playingAt(driver, A, 39500));
    driver.failVolumes = 1e6;
    await clock.run(() => ev.errors.length === 2); // the volume failure, then B's failed start
    driver.failVolumes = 0;
    ctl.stop();
    await clock.run();
    expect(driver.plays.map((p) => p.uri)).toEqual([A.uri, B.uri]);
    expect(driver.volume).toBe(0.8);
  });

  it("stop restores the volume even when pause fails", async () => {
    const { clock, driver, ctl } = setup([A, B], { latencyMs: 600 });
    await clock.run(() => driver.plays.length === 2);
    expect(driver.volume).toBeLessThan(0.8);
    driver.failPause = true;
    ctl.stop();
    await clock.run();
    expect(driver.volume).toBe(0.8);
  });
});
