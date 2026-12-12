// Web Playback SDK loader + device creation. Playback logic lives in src/player/engine.ts.
import { getAccessToken } from "./auth";

const CONNECT_TIMEOUT_MS = 15000;

export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

const NO_DRM =
  "Αυτός ο browser δεν μπορεί να παίξει μουσική από το Spotify (δεν έχει Widevine DRM). " +
  "Άνοιξε την εφαρμογή σε Chrome ή Edge (ή Firefox με ενεργό DRM). Ο browser μέσα στο Claude app δεν το υποστηρίζει.";

type DrmNavigator = { requestMediaKeySystemAccess?: Navigator["requestMediaKeySystemAccess"] };

/** The Web Playback SDK needs Widevine. Rejects with a clear message when the browser lacks it. */
export async function checkPlaybackSupport(nav: DrmNavigator = navigator): Promise<void> {
  const config: MediaKeySystemConfiguration[] = [
    { initDataTypes: ["cenc"], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] },
  ];
  try {
    if (!nav.requestMediaKeySystemAccess) throw new Error("no EME");
    await nav.requestMediaKeySystemAccess("com.widevine.alpha", config);
  } catch {
    throw new Error(NO_DRM);
  }
}

let sdkReady: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  sdkReady ??= new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve();
    const s = document.createElement("script");
    s.src = "https://sdk.scdn.co/spotify-player.js";
    s.onerror = () => {
      s.remove();
      sdkReady = null; // a later attempt loads it again
      reject(new Error("Δεν φόρτωσε ο player του Spotify (σύνδεση;)."));
    };
    document.body.appendChild(s);
  });
  return sdkReady;
}

export interface BrowserPlayer {
  player: Spotify.Player;
  deviceId: string;
}

/**
 * Creates the in-browser Spotify device. Requires Premium. Settles within CONNECT_TIMEOUT_MS;
 * on any failure the half-made device is disconnected.
 */
export async function createPlayer(): Promise<BrowserPlayer> {
  const made: { player?: Spotify.Player } = {};
  await checkPlaybackSupport();
  const connect = async (): Promise<BrowserPlayer> => {
    await loadSdk();
    const player = new Spotify.Player({
      name: "Spotify Mix",
      volume: 0.8,
      // Always answer: with no token the SDK raises authentication_error instead of waiting forever.
      getOAuthToken: (cb) =>
        void getAccessToken().then(
          (t) => cb(t ?? ""),
          (e: unknown) => {
            console.warn("Spotify token refresh failed", e);
            cb("");
          },
        ),
    });
    made.player = player;
    return new Promise((resolve, reject) => {
      player.addListener("ready", ({ device_id }) => resolve({ player, deviceId: device_id }));
      // Ignored once ready (the promise has settled); before that it means the device is gone.
      player.addListener("not_ready", () => reject(new Error("Ο player του Spotify αποσυνδέθηκε πριν ξεκινήσει.")));
      player.addListener("initialization_error", ({ message }) => reject(new Error(`SDK init: ${message}`)));
      player.addListener("authentication_error", ({ message }) => reject(new Error(`SDK auth: ${message}`)));
      player.addListener("account_error", () => reject(new Error("Χρειάζεται Spotify Premium.")));
      void player.connect();
    });
  };
  try {
    return await withTimeout(connect(), CONNECT_TIMEOUT_MS, "Δεν συνδέθηκε ο player του Spotify.");
  } catch (e) {
    made.player?.disconnect();
    throw e;
  }
}
