// Test doubles for the set engine: a virtual clock and a simulated playback device. Tests only.
//
// FakeClock design (deterministic, no real waiting):
// - `sleep(ms)` never advances time by itself. It queues a timer {wake time, sequence number}.
// - The test drives time with `run()` / `advanceTo()`. Each step first yields one macrotask
//   (`setImmediate`), so every pending promise chain settles and registers its next sleep.
//   Only then is the earliest timer (ties broken by registration order) woken, with the
//   virtual time set to its wake time. Concurrent sleepers (engine loop, a pending `play`)
//   therefore interleave in a fixed order on every run.
// - Code under test must wait only through this clock (no real timers or I/O).
import type { Clock, PlaybackDriver, PlaybackState } from "./engine";

interface Timer {
  at: number;
  seq: number;
  wake: () => void;
}

const settle = () => new Promise<void>((r) => setImmediate(r));

export class FakeClock implements Clock {
  private t = 0;
  private seq = 0;
  private timers: Timer[] = [];

  now(): number {
    return this.t;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((wake) => this.timers.push({ at: this.t + Math.max(0, ms), seq: this.seq++, wake }));
  }

  private next(): Timer | undefined {
    this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
    return this.timers[0];
  }

  /** Wakes timers in order until `until()` holds or nothing is pending. Throws past `maxMs` of virtual time. */
  async run(until?: () => boolean, maxMs = 3_600_000): Promise<void> {
    for (;;) {
      await settle();
      if (until?.()) return;
      const t = this.next();
      if (!t) return;
      if (t.at > maxMs) throw new Error(`FakeClock: still busy at ${maxMs} ms of virtual time`);
      this.timers.shift();
      this.t = t.at;
      t.wake();
    }
  }

  /** Runs every timer due up to `ms`, then sets the time to `ms`. */
  async advanceTo(ms: number): Promise<void> {
    for (;;) {
      await settle();
      const t = this.next();
      if (!t || t.at > ms) break;
      this.timers.shift();
      this.t = t.at;
      t.wake();
    }
    this.t = Math.max(this.t, ms);
    await settle();
  }
}

export interface FakeDriverOptions {
  latencyMs: number;
  /** The first n `play` calls for a uri reject (after the latency). */
  failPlays?: Record<string, number>;
  /** Per uri: when the position reaches this second the track ends (paused at 0, like Spotify). */
  endAtSec?: Record<string, number>;
  /** Per uri: latency (ms) of every `play` for that uri, instead of `latencyMs`. */
  slowPlays?: Record<string, number>;
}

export type DriverEvent =
  | { t: number; kind: "play"; uri: string; positionMs: number }
  | { t: number; kind: "audible"; uri: string; positionMs: number; external: boolean }
  | { t: number; kind: "volume"; v: number; uri: string | null; positionMs: number }
  | { t: number; kind: "pause" | "resume" };

interface Current {
  uri: string;
  basePos: number; // position at baseT
  baseT: number;
  paused: boolean;
}

export class FakeDriver implements PlaybackDriver {
  readonly plays: { uri: string; positionMs: number }[] = [];
  readonly log: DriverEvent[] = [];
  volume = 1;
  /** Latency of the next `play` calls (tests may change it mid-run). */
  latencyMs: number;
  /** The next n `setVolume` calls reject. */
  failVolumes = 0;
  /** `pause` rejects while true. */
  failPause = false;
  /** `state()` returns null while true (device state lost); playback itself goes on. */
  stateNull = false;
  private cur: Current | null = null;
  private fails: Record<string, number>;

  constructor(
    private clock: FakeClock,
    private opts: FakeDriverOptions,
  ) {
    this.fails = { ...(opts.failPlays ?? {}) };
    this.latencyMs = opts.latencyMs;
  }

  /** What the device is doing right now (synchronous, for tests). */
  snapshot(): PlaybackState | null {
    const c = this.cur;
    if (!c) return null;
    const pos = c.paused ? c.basePos : c.basePos + (this.clock.now() - c.baseT);
    const endAt = this.opts.endAtSec?.[c.uri];
    if (endAt !== undefined && pos >= endAt * 1000) {
      this.cur = { uri: c.uri, basePos: 0, baseT: this.clock.now(), paused: true };
      return { uri: c.uri, positionMs: 0, paused: true };
    }
    return { uri: c.uri, positionMs: pos, paused: c.paused };
  }

  async play(uri: string, positionMs: number): Promise<void> {
    this.plays.push({ uri, positionMs });
    this.log.push({ t: this.clock.now(), kind: "play", uri, positionMs });
    const fail = (this.fails[uri] ?? 0) > 0;
    if (fail) this.fails[uri]--;
    await this.clock.sleep(this.opts.slowPlays?.[uri] ?? this.latencyMs);
    if (fail) throw new Error(`play failed: ${uri}`);
    this.switchTo(uri, positionMs, false);
  }

  /** Someone starts a track from another Spotify app (takes effect at once). */
  userPlay(uri: string, positionMs: number): void {
    this.switchTo(uri, positionMs, true);
  }

  /** Someone resumes the paused device from another Spotify app (takes effect at once). */
  userResume(): void {
    if (this.cur?.paused) this.cur = { ...this.cur, baseT: this.clock.now(), paused: false };
    this.log.push({ t: this.clock.now(), kind: "resume" });
  }

  async setVolume(v: number): Promise<void> {
    if (this.failVolumes > 0) {
      this.failVolumes--;
      throw new Error("setVolume failed");
    }
    this.volume = v;
    const s = this.snapshot();
    this.log.push({ t: this.clock.now(), kind: "volume", v, uri: s?.uri ?? null, positionMs: s?.positionMs ?? 0 });
  }

  async state(): Promise<PlaybackState | null> {
    return this.stateNull ? null : this.snapshot();
  }

  async pause(): Promise<void> {
    if (this.failPause) throw new Error("pause failed");
    const s = this.snapshot();
    if (s && this.cur) this.cur = { ...this.cur, basePos: s.positionMs, baseT: this.clock.now(), paused: true };
    this.log.push({ t: this.clock.now(), kind: "pause" });
  }

  async resume(): Promise<void> {
    if (this.cur) this.cur = { ...this.cur, baseT: this.clock.now(), paused: false };
    this.log.push({ t: this.clock.now(), kind: "resume" });
  }

  private switchTo(uri: string, positionMs: number, external: boolean) {
    this.cur = { uri, basePos: positionMs, baseT: this.clock.now(), paused: false };
    this.log.push({ t: this.clock.now(), kind: "audible", uri, positionMs, external });
  }
}
