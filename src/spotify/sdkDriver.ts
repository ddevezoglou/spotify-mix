// Web Playback SDK behind the device-agnostic PlaybackDriver.
import { playOnDevice } from "./api";
import { createPlayer } from "./player";
import type { PlaybackDriver, PlaybackState } from "../player/engine";

const PLAY_TIMEOUT_MS = 8000;

export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export function toPlaybackState(s: Spotify.PlaybackState | null, now: number): PlaybackState | null {
  if (!s) return null;
  return {
    uri: s.track_window?.current_track?.uri ?? null,
    positionMs: s.paused ? s.position : s.position + (now - s.timestamp),
    paused: s.paused,
  };
}

let driver: Promise<PlaybackDriver> | null = null;

/** One "Spotify Mix" device per tab. Retryable if creation fails. */
export function getBrowserDriver(): Promise<PlaybackDriver> {
  driver ??= createPlayer().then(
    ({ player, deviceId }): PlaybackDriver => ({
      play: (uri, positionMs) =>
        withTimeout(playOnDevice(deviceId, uri, positionMs), PLAY_TIMEOUT_MS, "Το Spotify δεν απάντησε εγκαίρως."),
      setVolume: (v) => player.setVolume(Math.max(0.0001, Math.min(1, v))),
      state: async () => {
        try {
          return toPlaybackState(await player.getCurrentState(), Date.now());
        } catch {
          return null;
        }
      },
      pause: () => player.pause(),
      resume: () => player.resume(),
    }),
  );
  driver.catch(() => {
    driver = null;
  });
  return driver;
}
