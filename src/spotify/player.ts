// Web Playback SDK loader + device creation. Playback logic lives in src/player/engine.ts.
import { getAccessToken } from "./auth";

let sdkReady: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  sdkReady ??= new Promise((resolve) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve();
    const s = document.createElement("script");
    s.src = "https://sdk.scdn.co/spotify-player.js";
    document.body.appendChild(s);
  });
  return sdkReady;
}

export interface BrowserPlayer {
  player: Spotify.Player;
  deviceId: string;
}

/** Creates the in-browser Spotify device. Requires Premium. */
export async function createPlayer(): Promise<BrowserPlayer> {
  await loadSdk();
  const player = new Spotify.Player({
    name: "Spotify Mix",
    volume: 0.8,
    getOAuthToken: (cb) => void getAccessToken().then((t) => t && cb(t)),
  });
  return new Promise((resolve, reject) => {
    player.addListener("ready", ({ device_id }) => resolve({ player, deviceId: device_id }));
    player.addListener("initialization_error", ({ message }) => reject(new Error(`SDK init: ${message}`)));
    player.addListener("authentication_error", ({ message }) => reject(new Error(`SDK auth: ${message}`)));
    player.addListener("account_error", () => reject(new Error("Χρειάζεται Spotify Premium.")));
    void player.connect();
  });
}
