// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ getAccessToken: vi.fn(async () => "tok") }));

type Listener = (arg: unknown) => void;

/** Stand-in for the SDK's Spotify.Player. */
class FakeSdkPlayer {
  static last: FakeSdkPlayer | null = null;
  listeners: Record<string, Listener[]> = {};
  connect = vi.fn(async () => true);
  disconnect = vi.fn();
  constructor(public opts: { getOAuthToken(cb: (t: string) => void): void }) {
    FakeSdkPlayer.last = this;
  }
  addListener(ev: string, cb: Listener) {
    (this.listeners[ev] ??= []).push(cb);
    return true;
  }
  emit(ev: string, arg: unknown) {
    for (const cb of this.listeners[ev] ?? []) cb(arg);
  }
}

let scripts: HTMLScriptElement[] = [];
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const sdkReady = () => (window as unknown as { onSpotifyWebPlaybackSDKReady(): void }).onSpotifyWebPlaybackSDKReady();

beforeEach(() => {
  vi.resetModules();
  scripts = [];
  FakeSdkPlayer.last = null;
  vi.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(n: T): T => {
    scripts.push(n as unknown as HTMLScriptElement);
    return n;
  });
  (globalThis as unknown as { Spotify: unknown }).Spotify = { Player: FakeSdkPlayer };
  // happy-dom has no EME: pretend the browser supports Widevine, as Chrome does.
  Object.defineProperty(navigator, "requestMediaKeySystemAccess", {
    configurable: true,
    value: vi.fn().mockResolvedValue({ keySystem: "com.widevine.alpha" }),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createPlayer", () => {
  it("rejects with the DRM message before loading the SDK when Widevine is missing", async () => {
    (navigator.requestMediaKeySystemAccess as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("NotSupportedError"));
    const { createPlayer } = await import("./player");
    await expect(createPlayer()).rejects.toThrow(/Widevine/);
    expect(scripts).toHaveLength(0);
  });

  it("rejects when the SDK script fails to load, and a later attempt loads it again", async () => {
    const { createPlayer } = await import("./player");
    const p = createPlayer();
    const failed = expect(p).rejects.toThrow();
    await flush();
    expect(scripts).toHaveLength(1);
    scripts[0].onerror?.(new Event("error"));
    await failed;

    const p2 = createPlayer();
    await flush();
    expect(scripts).toHaveLength(2);
    sdkReady();
    await flush();
    FakeSdkPlayer.last!.emit("ready", { device_id: "d1" });
    await expect(p2).resolves.toMatchObject({ deviceId: "d1" });
  });

  it("rejects on not_ready before ready, and disconnects", async () => {
    const { createPlayer } = await import("./player");
    const p = createPlayer();
    const failed = expect(p).rejects.toThrow();
    await flush();
    sdkReady();
    await flush();
    FakeSdkPlayer.last!.emit("not_ready", { device_id: "d1" });
    await failed;
    expect(FakeSdkPlayer.last!.disconnect).toHaveBeenCalled();
  });

  it("times out when ready never fires, and disconnects", async () => {
    vi.useFakeTimers();
    const { createPlayer } = await import("./player");
    const p = createPlayer();
    const failed = expect(p).rejects.toThrow("Δεν συνδέθηκε ο player του Spotify.");
    await vi.advanceTimersByTimeAsync(0);
    sdkReady();
    await vi.advanceTimersByTimeAsync(15000);
    await failed;
    expect(FakeSdkPlayer.last!.disconnect).toHaveBeenCalled();
  });

  it("hands the SDK an empty token when the token fetch fails", async () => {
    const auth = await import("./auth");
    vi.mocked(auth.getAccessToken).mockRejectedValueOnce(new Error("offline"));
    const { createPlayer } = await import("./player");
    void createPlayer().catch(() => {});
    await flush();
    sdkReady();
    await flush();
    const cb = vi.fn();
    FakeSdkPlayer.last!.opts.getOAuthToken(cb);
    await flush();
    expect(cb).toHaveBeenCalledWith("");
  });
});

describe("checkPlaybackSupport", () => {
  it("passes when the browser has Widevine", async () => {
    const { checkPlaybackSupport } = await import("./player");
    const nav = { requestMediaKeySystemAccess: vi.fn().mockResolvedValue({ keySystem: "com.widevine.alpha" }) };
    await expect(checkPlaybackSupport(nav)).resolves.toBeUndefined();
    expect(nav.requestMediaKeySystemAccess).toHaveBeenCalledWith("com.widevine.alpha", expect.any(Array));
  });
  it("explains what to do when Widevine is missing", async () => {
    const { checkPlaybackSupport } = await import("./player");
    const nav = { requestMediaKeySystemAccess: vi.fn().mockRejectedValue(new Error("NotSupportedError")) };
    await expect(checkPlaybackSupport(nav)).rejects.toThrow(/Chrome/);
  });
  it("explains what to do when the browser has no DRM API at all", async () => {
    const { checkPlaybackSupport } = await import("./player");
    await expect(checkPlaybackSupport({})).rejects.toThrow(/Chrome/);
  });
});
