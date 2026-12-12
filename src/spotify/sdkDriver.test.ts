import { afterEach, describe, expect, it, vi } from "vitest";
import { toPlaybackState, withTimeout } from "./sdkDriver";

const sdk = (over: Record<string, unknown> = {}) =>
  ({
    position: 5000,
    timestamp: 1000,
    paused: false,
    track_window: { current_track: { uri: "spotify:track:a" } },
    ...over,
  }) as unknown as Spotify.PlaybackState;

describe("toPlaybackState", () => {
  it("returns null for a null state", () => {
    expect(toPlaybackState(null, 2000)).toBeNull();
  });
  it("extrapolates the position while playing", () => {
    expect(toPlaybackState(sdk(), 1750)).toEqual({ uri: "spotify:track:a", positionMs: 5750, paused: false });
  });
  it("uses the raw position when paused", () => {
    expect(toPlaybackState(sdk({ paused: true }), 9000)).toEqual({ uri: "spotify:track:a", positionMs: 5000, paused: true });
  });
  it("gives a null uri when there is no current track", () => {
    const s = sdk({ track_window: { current_track: null } });
    expect(toPlaybackState(s, 1000)?.uri).toBeNull();
  });
});

describe("withTimeout", () => {
  afterEach(() => vi.useRealTimers());

  it("resolves with the value and clears the timer", async () => {
    vi.useFakeTimers();
    await expect(withTimeout(Promise.resolve(7), 100, "x")).resolves.toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects when the promise hangs", async () => {
    vi.useFakeTimers();
    const p = withTimeout(new Promise<number>(() => {}), 100, "timed out");
    const assertion = expect(p).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });
  it("propagates the original rejection and clears the timer", async () => {
    vi.useFakeTimers();
    await expect(withTimeout(Promise.reject(new Error("boom")), 100, "x")).rejects.toThrow("boom");
    expect(vi.getTimerCount()).toBe(0);
  });
});
