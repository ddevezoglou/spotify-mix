// Device-agnostic set engine (design §7.2α, §7.3): plays each item from its start cue, fades out
// on its end cue from the *real* playback position, and starts the next track early by the
// measured device latency, so the gap stays small. The device plays one track at a time, and
// the volume is already 0 whenever a new track can become audible.
import type { PlayItem } from "./cues";
import type { TransitionTiming } from "./feedback";

export interface PlaybackState {
  uri: string | null;
  positionMs: number; // current position (the driver extrapolates, if needed)
  paused: boolean;
}

/** One playback device. `state()` should return null rather than throw on transient errors. */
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
  onDesync?(kind: "jumped" | "foreign", index: number | null): void;
  onEnd?(): void; // the set ran to its end (not after stop() or a foreign track)
}

export interface SetController {
  stop(): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  skip(): void;
  setEnd(index: number, endSec: number): void;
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

interface PlayHandle {
  index: number;
  calledAt: number; // when the latest attempt was sent
  ok: boolean | null; // null while pending
}
interface Audible {
  at: number;
  posMs: number;
}
/** The track we just left, until the next one is audible. */
interface Outgoing {
  index: number;
  uri: string;
  outSec: number;
  skipped: boolean;
  endAt: number | null; // known end time (skip/early end); otherwise extrapolated from lastT/lastPos
  endMs: number;
  lastT: number;
  lastPos: number;
}
type Outcome =
  | { kind: "next"; out: Outgoing }
  | { kind: "jump"; to: number; audible: Audible }
  | { kind: "end" }
  | { kind: "stop" };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function runSet(driver: PlaybackDriver, items: PlayItem[], opts: EngineOptions): SetController {
  const clock = opts.clock ?? realClock;
  const ends = items.map((it) => it.segment.endSec);
  const latencies: number[] = [];
  let stopped = false;
  let paused = false;
  let skipRequested = false;
  let vol = -1; // last volume the device accepted (unknown at first)
  let prefired: PlayHandle | null = null;

  const latencyMs = () => (latencies.length ? median(latencies) : INITIAL_LATENCY_MS);

  async function setVol(v: number) {
    await driver.setVolume(v);
    vol = v;
  }

  /** Sends play for item i (one retry after RETRY_MS) without waiting for it. */
  function sendPlay(i: number): PlayHandle {
    const h: PlayHandle = { index: i, calledAt: clock.now(), ok: null };
    const { uri, segment } = items[i];
    void (async () => {
      for (let attempt = 0; attempt < 2 && !stopped; attempt++) {
        if (attempt) await clock.sleep(RETRY_MS);
        if (stopped) break;
        h.calledAt = clock.now();
        try {
          await driver.play(uri, Math.round(segment.startSec * 1000));
          h.ok = true;
          return;
        } catch {
          // retried once, then reported by waitAudible
        }
      }
      h.ok = false;
    })();
    return h;
  }

  /** Polls until item i is playing with an advancing position. Also tracks the outgoing track. */
  async function waitAudible(i: number, h: PlayHandle, prev: Outgoing | null): Promise<Audible | "failed" | null> {
    let cand: Audible | null = null;
    for (;;) {
      if (stopped) return null;
      if (h.ok === false || clock.now() - h.calledAt > START_TIMEOUT_MS) return "failed";
      const s = await driver.state();
      if (stopped) return null;
      const t = clock.now();
      if (s && prev && s.uri === prev.uri && !s.paused) [prev.lastT, prev.lastPos] = [t, s.positionMs];
      if (s && s.uri === items[i].uri && !s.paused) {
        if (cand && s.positionMs > cand.posMs) return cand;
        cand = { at: t, posMs: s.positionMs };
      } else cand = null;
      await clock.sleep(TICK_FAST);
    }
  }

  /** Plays item i (already audible) until its cut. Volume = min(fade-in, fade-out, skip fade). */
  async function runItem(i: number, a: Audible): Promise<Outcome> {
    const it = items[i];
    const last = i === items.length - 1;
    const v0 = Math.min(Math.max(vol, 0), opts.volume);
    let lastPos = a.posMs;
    let skipAt: number | null = null;
    for (;;) {
      if (stopped) return { kind: "stop" };
      if (paused) {
        await clock.sleep(TICK_SLOW);
        continue;
      }
      const s = await driver.state();
      if (stopped) return { kind: "stop" };
      const t = clock.now();
      if (s?.uri && s.uri !== it.uri) return desync(s.uri, s.positionMs, t);
      if (s?.uri) {
        const ended = (s.paused && s.positionMs === 0) || s.positionMs >= it.durationSec * 1000 - ENDED_MARGIN_MS;
        if (!ended) lastPos = s.positionMs;
        opts.onProgress?.(i, lastPos / 1000);
        if (skipRequested && skipAt === null) [skipAt, skipRequested] = [t, false];

        const remaining = ends[i] * 1000 - lastPos;
        const fadeIn = v0 + (opts.volume - v0) * Math.min(1, (t - a.at) / opts.fadeInMs);
        const fadeOut = opts.volume * Math.min(1, Math.max(0, remaining) / opts.fadeOutMs);
        const skipFade = skipAt === null ? opts.volume : opts.volume * Math.max(0, 1 - (t - skipAt) / SKIP_FADE_MS);
        const prefire = !last && skipAt === null && remaining <= latencyMs();
        // Prefire: the next track may become audible any moment from now, so silence this one first.
        const target = ended || prefire ? 0 : Math.min(fadeIn, fadeOut, skipFade);
        if (target !== vol) await setVol(target);
        if (stopped) return { kind: "stop" };

        if (target === 0 && (ended || prefire || skipAt !== null || remaining <= 0)) {
          if (last) return { kind: "end" };
          if (prefire && !ended) prefired = sendPlay(i + 1);
          const known = ended || skipAt !== null ? t : null;
          const out = { index: i, uri: it.uri, outSec: lastPos / 1000, skipped: skipAt !== null, endAt: known };
          return { kind: "next", out: { ...out, endMs: ends[i] * 1000, lastT: t, lastPos } };
        }
        const fast = remaining < FAST_WINDOW_MS || t - a.at < opts.fadeInMs || skipAt !== null;
        await clock.sleep(fast ? TICK_FAST : TICK_SLOW);
      } else await clock.sleep(TICK_SLOW);
    }
  }

  /** The device plays something we did not start: follow a set track, stop on anything else. */
  function desync(uri: string, posMs: number, t: number): Outcome {
    const j = items.findIndex((x) => x.uri === uri);
    if (j >= 0) {
      opts.onDesync?.("jumped", j);
      return { kind: "jump", to: j, audible: { at: t, posMs } };
    }
    stopped = true;
    opts.onDesync?.("foreign", null);
    return { kind: "stop" };
  }

  function transition(prev: Outgoing, i: number, a: Audible): TransitionTiming {
    const endAt = prev.endAt ?? prev.lastT + (prev.endMs - prev.lastPos);
    return {
      index: i,
      fromId: items[prev.index].id,
      toId: items[i].id,
      plannedEndSec: ends[prev.index],
      actualOutSec: prev.outSec,
      plannedStartSec: items[i].segment.startSec,
      actualInSec: a.posMs / 1000,
      gapMs: Math.round(a.at - endAt),
      skipped: prev.skipped,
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

  async function main() {
    let i = opts.startIndex ?? 0;
    let prev: Outgoing | null = null;
    let landed: Audible | null = null; // set after a jump: the track is already playing
    while (i < items.length) {
      opts.onTrack?.(i);
      let a = landed;
      landed = null;
      if (!a) {
        let h: PlayHandle | null = prefired?.index === i ? prefired : null;
        prefired = null;
        if (!h) {
          await setVol(0);
          if (stopped) return;
          h = sendPlay(i);
        }
        const w = await waitAudible(i, h, prev);
        if (w === null) return;
        if (w === "failed") {
          opts.onError?.(`Δεν ξεκίνησε το «${items[i].name}». Πάμε στο επόμενο.`);
          i++;
          continue;
        }
        a = w;
        latencies.push(a.at - h.calledAt);
        if (latencies.length > 5) latencies.shift();
        if (prev) opts.onTransition?.(transition(prev, i, a));
      }
      prev = null;
      const r = await runItem(i, a);
      if (r.kind === "stop") return;
      if (r.kind === "end") break;
      if (r.kind === "jump") {
        opts.onTransition?.(jumpTransition(i, r.to, r.audible));
        [i, landed] = [r.to, r.audible];
        continue;
      }
      [prev, i] = [r.out, i + 1];
    }
    if (stopped) return;
    await driver.pause();
    await driver.setVolume(opts.volume);
    opts.onEnd?.();
  }

  main().catch((e: unknown) => {
    if (stopped) return;
    stopped = true;
    opts.onError?.(e instanceof Error ? e.message : String(e));
  });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      void driver
        .pause()
        .then(() => driver.setVolume(opts.volume))
        .catch(() => {});
    },
    async pause() {
      if (stopped || paused) return;
      paused = true;
      await driver.pause();
    },
    async resume() {
      if (stopped || !paused) return;
      await driver.resume();
      paused = false;
    },
    skip() {
      skipRequested = true;
    },
    setEnd(index, endSec) {
      if (index >= 0 && index < ends.length) ends[index] = endSec;
    },
    get latencyMs() {
      return latencyMs();
    },
  };
}
