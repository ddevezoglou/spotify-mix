// Device-agnostic set engine (design §7.2α, §7.3): plays each item from its start cue and fades
// it out from the *real* playback position so the volume reaches 0 exactly at the end cue. The
// next track is sent early by the measured device latency, so the gap stays small. The device
// plays one track at a time: the next track replaces the current one (never two at once), and
// with an accurate estimate it lands when the ramp is already at 0.
import type { PlayItem } from "./cues";
import type { TransitionTiming } from "./feedback";

export interface PlaybackState {
  uri: string | null;
  positionMs: number; // current position (the driver extrapolates, if needed)
  paused: boolean;
}

/**
 * One playback device.
 * - `state()` returns null rather than throwing on transient errors (a throw is treated as null).
 *   For up to LOST_STATE_MS the engine dead-reckons the position, so cuts stay on time. Longer
 *   than that (after a play succeeded) means the device is no longer active (e.g. playback moved
 *   to a phone): the engine stops cutting, like for a foreign track, and reports "lost".
 * - `play()` should settle (resolve or reject) within a few seconds: the engine never sends a new
 *   play while an earlier one is still pending (it gives up waiting after START_TIMEOUT_MS).
 * - A rejected `setVolume`/`pause`/`resume` is reported through `onError`; the engine carries on.
 */
export interface PlaybackDriver {
  play(uri: string, positionMs: number): Promise<void>;
  setVolume(v: number): Promise<void>; // 0..1
  state(): Promise<PlaybackState | null>;
  pause(): Promise<void>;
  resume(): Promise<void>;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface EngineOptions {
  volume: number;
  fadeOutMs: number;
  fadeInMs: number;
  clock?: Clock;
  startIndex?: number;
  onTrack?(index: number): void;
  onProgress?(index: number, positionSec: number): void;
  onTransition?(t: TransitionTiming): void;
  onError?(message: string): void;
  /** jumped: following a set track started elsewhere. foreign/lost: the engine halted. */
  onDesync?(kind: "jumped" | "foreign" | "lost", index: number | null): void;
  /** MAX_FAILED_STARTS starts failed in a row: the engine halted at `index` (no onEnd). */
  onStall?(index: number): void;
  /** The pause state changed (pause()/resume(), or a resume from another app). */
  onPausedChange?(paused: boolean): void;
  onEnd?(): void; // the set ran to its end (not after stop(), a desync or a stall)
}

export interface SetController {
  stop(): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  skip(): void;
  setEnd(index: number, endSec: number): void;
  /** Changes the fade lengths; they apply from the next tick (the current fade keeps going smoothly down). */
  setFade(fadeOutMs: number, fadeInMs: number): void;
  readonly latencyMs: number;
}

const TICK_SLOW = 100;
const TICK_FAST = 20;
const FAST_WINDOW_MS = 1500;
const SKIP_FADE_MS = 150;
const RETRY_MS = 500;
const START_TIMEOUT_MS = 8000;
const INITIAL_LATENCY_MS = 300;
const ENDED_MARGIN_MS = 500;
const LOST_STATE_MS = 5000;
const MAX_FAILED_STARTS = 3;

interface PlayHandle {
  index: number;
  calledAt: number; // when the latest attempt was sent
  ok: boolean | null; // null while pending
  okAt: number; // when play resolved
  abandoned: boolean; // the engine stopped waiting for it: no retry, and pause it if it lands late
}
interface Audible {
  at: number;
  posMs: number;
}
/** The track we are leaving: it keeps its ramp until the next one is audible. */
interface Outgoing {
  index: number;
  uri: string;
  endMs: number;
  lastT: number; // last time it was seen playing, and where
  lastPos: number;
  outSec: number | null; // position when its volume reached 0
  endAt: number | null; // known cut time (skip, early end); otherwise extrapolated
  skipAt: number | null;
}
type Desync = { kind: "jump"; from: number; to: number; audible: Audible } | { kind: "stop" };
type Outcome = { kind: "next"; out: Outgoing } | { kind: "end" } | Desync;
type Wait = { kind: "audible"; a: Audible } | { kind: "failed" } | Desync;

const STOP = { kind: "stop" } as const;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function runSet(driver: PlaybackDriver, items: PlayItem[], opts: EngineOptions): SetController {
  const clock = opts.clock ?? realClock;
  const ends = items.map((it) => it.segment.endSec);
  const fade = { out: Math.max(1, opts.fadeOutMs), in: Math.max(1, opts.fadeInMs) }; // live, see setFade
  const latencies: number[] = [];
  let stopped = false;
  let paused = false;
  let skipRequested = false;
  let vol = -1; // last volume the device accepted (unknown at first)
  let volFailing = false;
  let prefired: PlayHandle | null = null;
  let current = -1; // item the engine is loading or playing
  const inflight = new Set<PlayHandle>();
  let nullSince: number | null = null;
  let lastOkAt: number | null = null; // when a play last succeeded (the device was active then)
  let pauseSeen = false; // the device was seen paused since pause(): a later "playing" is a resume elsewhere

  const latencyMs = () => (latencies.length ? median(latencies) : INITIAL_LATENCY_MS);
  // Each value is held for one fast tick, so it is the ramp's level at the *end* of that tick:
  // the held volume never exceeds the linear ramp, which reaches 0 exactly at the end cue.
  const fadeOutLevel = (remainingMs: number) => opts.volume * clamp01((remainingMs - TICK_FAST) / fade.out);
  const skipLevel = (skipAt: number | null, t: number) =>
    skipAt === null ? opts.volume : opts.volume * clamp01(1 - (t - skipAt) / SKIP_FADE_MS);

  /**
   * Reads the device state. Missing for more than LOST_STATE_MS since a play succeeded: the device
   * is gone, so halt (callers check `stopped` right after) and hand the volume back.
   */
  async function readState(): Promise<(PlaybackState & { uri: string }) | null> {
    const s = await driver.state().catch(() => null);
    const t = clock.now();
    if (s?.uri) nullSince = null;
    else {
      nullSince ??= t;
      if (lastOkAt !== null && t - Math.max(nullSince, lastOkAt) > LOST_STATE_MS && !stopped) {
        halt();
        opts.onDesync?.("lost", null);
        void attempt(() => driver.setVolume(opts.volume));
      }
    }
    return s?.uri ? { ...s, uri: s.uri } : null;
  }

  function setPaused(p: boolean) {
    if (paused === p) return;
    paused = p;
    if (p) pauseSeen = false;
    opts.onPausedChange?.(p);
  }

  function halt() {
    stopped = true;
    for (const h of inflight) h.abandoned = true;
  }

  async function attempt(f: () => Promise<void>): Promise<boolean> {
    try {
      await f();
      return true;
    } catch (e) {
      opts.onError?.(message(e));
      return false;
    }
  }

  /** Sets the volume; a failure is reported once per streak and retried on the next tick. */
  async function setVol(v: number) {
    if (v === vol) return;
    try {
      await driver.setVolume(v);
      [vol, volFailing] = [v, false];
    } catch (e) {
      if (!volFailing) opts.onError?.(message(e));
      volFailing = true;
    }
  }

  /** Sends play for item i (one retry after RETRY_MS) without waiting for it. */
  function sendPlay(i: number): PlayHandle {
    const h: PlayHandle = { index: i, calledAt: clock.now(), ok: null, okAt: 0, abandoned: false };
    const { uri, segment } = items[i];
    inflight.add(h);
    void (async () => {
      for (let n = 0; n < 2; n++) {
        if (n) await clock.sleep(RETRY_MS);
        if (stopped || h.abandoned) break;
        h.calledAt = clock.now();
        try {
          await driver.play(uri, Math.round(segment.startSec * 1000));
          [h.ok, h.okAt, lastOkAt] = [true, clock.now(), clock.now()];
          // Landed after the engine gave up on it (stop, timeout, desync): don't let it play on.
          if (h.abandoned && (stopped || current !== i)) await attempt(() => driver.pause());
          return;
        } catch {
          // retried once, then reported by the caller
        }
      }
      h.ok = false;
    })().finally(() => inflight.delete(h));
    return h;
  }

  /** The outgoing track is still playing: continue its ramp (end cue or skip), never upwards. */
  async function fadeOutgoing(p: Outgoing, posMs: number, t: number) {
    [p.lastT, p.lastPos] = [t, posMs];
    if (skipRequested && p.skipAt === null && vol > 0) [p.skipAt, skipRequested] = [t, false];
    const level = Math.min(fadeOutLevel(p.endMs - posMs), skipLevel(p.skipAt, t));
    if (level < vol) await setVol(level);
    if (level === 0 && p.outSec === null) {
      p.outSec = posMs / 1000;
      if (p.skipAt !== null) p.endAt = t;
    }
  }

  /**
   * Load window: polls until item i plays with an advancing position, meanwhile ramping the
   * outgoing track. A track that was already playing when we asked is not a desync.
   */
  async function waitAudible(i: number, h: PlayHandle, prev: Outgoing | null): Promise<Wait> {
    const uri = items[i].uri;
    let cand: Audible | null = null;
    let old: string | undefined;
    for (;;) {
      if (stopped) return STOP;
      if (h.ok === false || clock.now() - h.calledAt > START_TIMEOUT_MS) return { kind: "failed" };
      const s = await readState();
      if (stopped) return STOP;
      const t = clock.now();
      if (!s) {
        // No state: trust a resolved play, and keep ramping the outgoing track by dead reckoning.
        if (h.ok === true) return { kind: "audible", a: { at: t, posMs: items[i].segment.startSec * 1000 + t - h.okAt } };
        if (prev) await fadeOutgoing(prev, prev.lastPos + (t - prev.lastT), t);
      } else {
        old ??= s.uri;
        if (s.uri === uri) {
          const here = s.paused ? null : { at: t, posMs: s.positionMs };
          if (here && paused) {
            await attempt(() => driver.pause()); // paused during the load: pause it once it starts
            return { kind: "audible", a: here };
          }
          if (here && cand && here.posMs > cand.posMs) return { kind: "audible", a: cand };
          cand = here;
        } else {
          cand = null;
          if (prev?.uri === s.uri) {
            if (!s.paused) await fadeOutgoing(prev, s.positionMs, t);
          } else if (s.uri !== old) return desync(s.uri, s.positionMs, t, prev?.index ?? i);
        }
      }
      await clock.sleep(TICK_FAST);
    }
  }

  /** Plays item i (already audible) until its cut or prefire. Volume = min(fade-in, fade-out, skip). */
  async function runItem(i: number, a: Audible): Promise<Outcome> {
    const it = items[i];
    const last = i === items.length - 1;
    const v0 = Math.min(Math.max(vol, 0), opts.volume); // fade in from wherever the volume is
    let fadeFrom = a.at;
    let pausedAt: number | null = null;
    let lastPos = a.posMs;
    let skipAt: number | null = null;
    let seenT = a.at; // last real observation, for dead reckoning
    let seenPos = a.posMs;
    for (;;) {
      if (stopped) return STOP;
      if (paused) {
        // Keep watching the device: it may be resumed or changed from another Spotify app.
        pausedAt ??= clock.now();
        const s = await readState();
        if (stopped) return STOP;
        if (s && s.uri !== it.uri) {
          if (!s.paused) setPaused(false);
          return desync(s.uri, s.positionMs, clock.now(), i);
        }
        if (s?.paused) pauseSeen = true;
        else if (s && pauseSeen) {
          setPaused(false); // resumed elsewhere: the cut logic picks up from here
          continue;
        }
        await clock.sleep(TICK_SLOW);
        continue;
      }
      if (pausedAt !== null) {
        const d: number = clock.now() - pausedAt;
        [fadeFrom, seenT, pausedAt] = [fadeFrom + d, seenT + d, null];
      }
      const real = await readState();
      if (stopped) return STOP;
      const t = clock.now();
      if (real && real.uri !== it.uri) return desync(real.uri, real.positionMs, t, i);
      if (real) [seenT, seenPos] = [t, real.positionMs];
      const s = real ?? { uri: it.uri, positionMs: seenPos + (t - seenT), paused: false };
      // Natural end: paused at 0, or (when the cue is earlier than that) the last half second.
      const durMs = it.durationSec * 1000;
      const nearEnd = ends[i] * 1000 < durMs - ENDED_MARGIN_MS && s.positionMs >= durMs - ENDED_MARGIN_MS;
      const ended = (s.paused && s.positionMs === 0) || nearEnd;
      if (!ended) lastPos = s.positionMs;
      opts.onProgress?.(i, lastPos / 1000);
      if (skipRequested && skipAt === null) [skipAt, skipRequested] = [t, false];

      const remaining = ends[i] * 1000 - lastPos;
      const fadeIn = v0 + (opts.volume - v0) * clamp01((t - fadeFrom) / fade.in);
      const out = fadeOutLevel(remaining);
      const skip = skipLevel(skipAt, t);
      await setVol(ended ? 0 : Math.min(fadeIn, out, skip));
      if (stopped) return STOP;

      const leaving = (outSec: number | null, endAt: number | null): Outcome => ({
        kind: "next",
        out: { index: i, uri: it.uri, endMs: ends[i] * 1000, lastT: t, lastPos, outSec, endAt, skipAt },
      });
      if (ended || skip === 0 || (last && out === 0)) return last ? { kind: "end" } : leaving(lastPos / 1000, t);
      if (!last && skipAt === null && remaining <= latencyMs()) {
        // Prefire: send the next track now; the ramp continues while it loads (see waitAudible).
        prefired = sendPlay(i + 1);
        return leaving(out === 0 ? lastPos / 1000 : null, null);
      }
      const fast = remaining < Math.max(FAST_WINDOW_MS, fade.out + TICK_SLOW) || t - fadeFrom < fade.in || skipAt !== null;
      await clock.sleep(fast ? TICK_FAST : TICK_SLOW);
    }
  }

  /** The device plays something we did not start: follow a set track, stop on anything else. */
  function desync(uri: string, posMs: number, t: number, from: number): Desync {
    const j = items.findIndex((x) => x.uri === uri);
    if (j >= 0) {
      opts.onDesync?.("jumped", j);
      return { kind: "jump", from, to: j, audible: { at: t, posMs } };
    }
    halt();
    opts.onDesync?.("foreign", null);
    void attempt(() => driver.setVolume(opts.volume)); // give the user their level back, then hands off
    return STOP;
  }

  function transition(p: Outgoing, i: number, a: Audible): TransitionTiming {
    // Replaced before its ramp reached 0 (device faster than the estimate, or a skip in progress).
    const cutAt = p.skipAt !== null ? a.at : p.lastT + (p.endMs - p.lastPos);
    return {
      index: i,
      fromId: items[p.index].id,
      toId: items[i].id,
      plannedEndSec: ends[p.index],
      actualOutSec: p.outSec ?? p.lastPos / 1000,
      plannedStartSec: items[i].segment.startSec,
      actualInSec: a.posMs / 1000,
      gapMs: Math.round(a.at - (p.endAt ?? cutAt)),
      skipped: p.skipAt !== null,
      interrupted: false,
    };
  }

  /** Someone else changed the track: no cut of ours, so no out/gap timing. */
  function jumpTransition(from: number, to: number, a: Audible): TransitionTiming {
    return {
      index: to,
      fromId: items[from].id,
      toId: items[to].id,
      plannedEndSec: ends[from],
      actualOutSec: null,
      plannedStartSec: items[to].segment.startSec,
      actualInSec: a.posMs / 1000,
      gapMs: null,
      skipped: false,
      interrupted: true,
    };
  }

  /** Starts item i (unless prefired), waits until it is audible and reports the transition. */
  async function start(i: number, prev: Outgoing | null): Promise<Wait> {
    let h = prefired?.index === i ? prefired : null;
    prefired = null;
    if (!h) {
      // Never two loads at once: let an abandoned request settle first (bounded).
      const since = clock.now();
      while (inflight.size && !stopped && clock.now() - since < START_TIMEOUT_MS) await clock.sleep(TICK_FAST);
      if (stopped) return STOP; // stop() already restored the volume: don't zero it again
      await setVol(0);
      if (stopped) return STOP;
      h = sendPlay(i);
    }
    const w = await waitAudible(i, h, prev);
    if (w.kind !== "audible") h.abandoned = true;
    else {
      latencies.push(w.a.at - h.calledAt);
      if (latencies.length > 5) latencies.shift();
      if (prev) opts.onTransition?.(transition(prev, i, w.a));
    }
    return w;
  }

  async function main() {
    let i = opts.startIndex ?? 0;
    let prev: Outgoing | null = null;
    let landed: Audible | null = null; // after a jump: the track is already playing
    let failures = 0; // consecutive failed starts
    while (i < items.length) {
      current = i;
      opts.onTrack?.(i);
      let r: Wait | Outcome = landed ? { kind: "audible", a: landed } : await start(i, prev);
      landed = null;
      if (r.kind === "audible") {
        [prev, failures] = [null, 0];
        r = await runItem(i, r.a);
      }
      if (r.kind === "stop") return;
      if (r.kind === "end") break;
      if (r.kind === "failed") {
        if (++failures >= MAX_FAILED_STARTS) {
          // Probably an outage: don't burn through the set. Halt here; the session stays resumable.
          halt();
          await attempt(() => driver.pause());
          await attempt(() => driver.setVolume(opts.volume));
          opts.onError?.(`Δεν ξεκίνησε το «${items[i].name}». Σταμάτησα μετά από ${failures} αποτυχίες στη σειρά.`);
          opts.onStall?.(i);
          return;
        }
        opts.onError?.(`Δεν ξεκίνησε το «${items[i].name}». Πάμε στο επόμενο.`);
        i++;
        continue;
      }
      if (r.kind === "jump") {
        opts.onTransition?.(jumpTransition(r.from, r.to, r.audible));
        [i, landed, prev] = [r.to, r.audible, null];
        continue;
      }
      [prev, i] = [r.out, i + 1];
    }
    if (stopped) return;
    await attempt(() => driver.pause());
    await attempt(() => driver.setVolume(opts.volume));
    opts.onEnd?.();
  }

  main().catch((e: unknown) => {
    if (stopped) return;
    halt();
    opts.onError?.(message(e));
  });

  return {
    stop() {
      if (stopped) return;
      halt();
      // Restore the volume even when pause rejects: never leave the user's device at 0.
      void driver
        .pause()
        .catch(() => {})
        .finally(() => driver.setVolume(opts.volume).catch(() => {}));
    },
    async pause() {
      if (stopped || paused) return;
      setPaused(true);
      if (!(await attempt(() => driver.pause()))) setPaused(false);
    },
    async resume() {
      if (stopped || !paused) return;
      if (await attempt(() => driver.resume())) setPaused(false);
    },
    skip() {
      skipRequested = true;
    },
    setEnd(index, endSec) {
      if (index >= 0 && index < ends.length) ends[index] = endSec;
    },
    setFade(fadeOutMs, fadeInMs) {
      fade.out = Math.max(1, fadeOutMs);
      fade.in = Math.max(1, fadeInMs);
    },
    get latencyMs() {
      return latencyMs();
    },
  };
}
