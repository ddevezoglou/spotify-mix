# CLAUDE.md: spotify-mix

A "DJ for Spotify". The user describes a mood. The app builds a set of any length (for example a 6-hour party) and keeps that mood steady and spot on.

The user writes in Greek. Answer in Greek: simple, short and complete.

## Read first
- **Design (the authority):** `docs/superpowers/specs/2026-11-08-spotify-mix-design.md`
- **What has been built:** `docs/superpowers/plans/2026-11-08-engine-v1.md`
- **Open items and decisions taken:** `docs/BACKLOG.md`
- **Setup and commands:** `README.md`

## Product rules (do not break)
- **The app is the brain for Spotify Mix** (user decision, 2026-12-12). It selects tracks by mood from the user's playlist, orders them (BPM within 4%, Camelot key, energy curve) and creates a new playlist; the user presses **Mix** in Spotify and Spotify does the transitions (beat-matched blend). Only Spotify and licensed DJ apps may blend Spotify audio, and an account plays one stream at a time, so the app never mixes audio itself.
- Priority order: **track selection** first (it must match the mood: energy + dark/bright, plus the vocals choice), then **order**.
- **The source playlist is the genre** (user decision, 2026-12-12). No genre field or genre gate. A track tagged as another broad genre than the playlist's main one only gets a note («πιθανώς rock»), it is never excluded. Tempo works for any genre (60–200 BPM, fitted to the playlist's tempo centre).
- **Never two tracks at once from our app.** Spotify policy forbids third-party blends; blends come from Spotify Mix.
- **Never modify the user's playlists or library.** The output is always a **new** private playlist.
- Never pad a set with tracks that do not match. If there are not enough, report the shortfall.
- No API keys and no cost for end users. Every user brings their own Spotify Client ID, using the in-app guide.
- No unofficial or private Spotify APIs.

## Current state (2026-12-12)
- **Engine v1 is done.** The flow is: playlist or Saved → form → selection → order → cuts → new Spotify playlist, plus a data-coverage report.
- **Our own cut player (Phase 2) is hidden** under «Πειραματικό» in Sets. It works (Web Playback SDK, needs Chrome/Edge with Widevine), but without a blend each change sounds like a cut, which the user found unacceptable. Kept for possible later use.
- **Result screen** shows each transition's BPM difference and key fit (⚠ when rough) and Mix instructions.
- **Live site:** https://ddevezoglou.github.io/spotify-mix/ (GitHub Pages, deployed from `main` by `.github/workflows/pages.yml`).
- **Worker:** https://spotify-mix-worker.ddevezoglou.workers.dev (Cloudflare). It holds the `LASTFM_API_KEY` secret, `ALLOWED_ORIGINS` is set in `worker/wrangler.toml`, and the repo variable `WORKER_URL` points to it.
- **Phase 0 coverage (2026-11-09): 28%, no-go.** House playlist has 531 tracks. ReccoBeats covers 212. Deezer has the rest but with `bpm: 0`. Spotify artist genres come back empty, so that lookup was removed. Last.fm gives a clean subgenre for only 20% of tracks.
- The user's main criterion is **mood and similar sound**. The worst failure is a sudden genre change (for example melodic techno → deep house).
- **Audio analysis is designed and planned, but no code exists yet:**
  - Design: `docs/superpowers/specs/2026-11-09-audio-analysis-design.md`
  - Plan: `docs/superpowers/plans/2026-11-09-audio-analysis.md` (9 tasks; Task 1 is a go/no-go spike)
  - Decisions already taken: Deezer previews are used, for personal use; essentia.js is accepted, so the repo gets an AGPL-3.0 licence if the spike passes.

## Next
1. **User check:** build a set, create the playlist, play it with Spotify Mix, and report how the transitions sound.
2. **Run the audio-analysis plan, starting with Task 1 (spike).** It raises energy/vibe coverage (~27% today), which limits how many tracks a set can use. The execution method was not chosen yet. Recommendation: native (implement in-session, one final review). The user opens `spike.html` on the live site and sends back the JSON.
3. **Phase 3 plan:** free-text prompts through Cloudflare Workers AI (Gemini's free tier is not allowed for EEA users), a "whole Spotify" source, and per-user rate limits in the Worker.

## Dev
- `npm test` · `npm run typecheck` (checks app and worker) · `npm run dev` (http://127.0.0.1:5173/) · `npm run worker:dev` (needs `worker/.dev.vars`) · `npm run worker:deploy`
- `.env.local` needs `VITE_WORKER_URL`. `VITE_SPOTIFY_CLIENT_ID` is an optional dev default.
- Mix logic lives in `src/mix/` (pure functions with tests). Data sources live in `src/data/`, Spotify calls in `src/spotify/`, screens in `src/components/`.
- Spotify Dev Mode (2026): use `/playlists/{id}/items`, `POST /me/playlists`, search limit 10, and no batch `/artists`.
