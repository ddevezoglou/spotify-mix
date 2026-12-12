# Backlog: Engine v1

This lists the items the reviews found and left for later, plus the decisions taken during the build. Source: the per-task reviews and the final whole-branch review (2026-11-08).

## Decisions taken while building (and what each costs if wrong)
| Decision | Why | Cost if wrong |
|---|---|---|
| Free AI = Cloudflare Workers AI, not Gemini | Gemini's free tier is not allowed for apps serving EEA users | — |
| Player: Spotify Connect primary, Web Playback SDK fallback | With Connect, music keeps playing if the tab dies | Superseded by the next row (2026-12-12) |
| The Worker accepts any valid Spotify user (no allowlist) | By design: anyone with their own Client ID may use the app | A third party could use up the Last.fm quota until per-user rate limits land (Phase 3) |
| Failed lookups (features, tags, genres) are never cached, only genuine "not found" (expires after 3 days) | Coverage must not be distorted | A few extra calls |
| Mood gate: mean ≥ 0.5 **and** each term ≤ 0.6 (`MAX_MOOD_TERM`) | Spec anti-goal: no vibe-breaking track | Fewer tracks pass. Tune the constants in `src/mix/select.ts` |
| Energy and valence both missing → excluded as "no-data" | Fewer tracks is better than an intruder | Smaller sets for playlists with sparse data |
| Coverage go = enough ≥ 80% **and** failed = 0. "Usable" % is also shown | An honest Phase 0 measurement | — |
| Saved sets keep only spec, order and cuts (`sm.sets.v2`) | Full profiles filled localStorage | Old `sm.sets.v1` entries are not read |
| Removed scopes `playlist-modify-public` and `user-top-read` | Least privilege | Phase 3 may need to add `user-top-read` back |
| Removed the Spotify artist-genres lookup (2026-11-09) | On the 531-track House playlist it returned 0 genres for 276 artists and failed for 48, blocking the coverage verdict. Genre now comes only from Last.fm tags | None while Spotify keeps the field empty |
| The playlist is the genre: no genre field or gate, no sound words; waves stay a form field (each form field now has a description); "enough data" = BPM + energy or valence; tempo 60–200 fitted to the playlist's centre (2026-12-12, user decision) | Sets came back empty: every track needed a house/techno tag and 110–150 BPM. The user treats each playlist as one genre | A stray track of another genre can enter a set. It gets a «πιθανώς X» note when tags exist (~20% of tracks); the audio-analysis embedding should cover the rest |
| The app is the brain for Spotify Mix; our cut player is hidden under «Πειραματικό» (2026-12-12, user decision) | Our player cannot blend (one stream per account, policy forbids third-party mixing), so changes sounded like cuts. Spotify Mix blends on the beat | No control over where Mix places transitions (it can be moved by hand). Selection and order stay ours |
| Set player: the browser (Web Playback SDK) is the primary device instead of Spotify Connect | Precise cuts and smooth fades. The tab is the device | If the tab closes, the music stops. A Connect driver can come later behind the same `PlaybackDriver` interface |
| Fade-out ends exactly at the cut. The next track is prefired at end − measured latency. The device plays one track, so the next track may start at the residual fade level (no overlap) (updates design §7.2a) | No two tracks at once, and the cut lands on the phrase boundary | When latency varies, the first ~100 ms of the next track can be slightly quiet |
| Corrections are stored per track as phrase offsets relative to the rule's point (not absolute time). Not for "full" style or tracks without BPM | They stay valid if the rules change, and apply to every set | A rule change shifts what an old correction means |
| Only one active session at a time. Starting a new set ends any other active session. Ending does not delete it: its feedback stays in Sets and in the export. Sessions are removed only beyond the limit of 30 (oldest exported or ended first) | Two sessions would fight over one device and one resume bar | A forgotten session is ended without a review |
| Feedback goes to Claude through an exported JSON file. No Claude API in the app for now. "Discover" stays outside the app (ask Claude for a playlist, then use it as a source) | No key and no cost for end users | Analysis is manual. Add the API in the Worker only if it proves needed |

## Open items (can wait)
### Set player (Phase 2)
- Engine: an abandoned load that lands on a set track is followed as a jump and can stall on a paused track. Stop during a load can blip the next track at full volume until pause lands. A never-settling play keeps later starts waiting up to 8 s. Autoplay after a natural end on a Connect device could read as a foreign track. `onTrack` fires at prefire, before audible. `main().catch` doesn't restore volume. `engine.ts` is ~490 lines (consider a split).
- Driver: the play timeout doesn't abort the fetch (use an `AbortSignal`). ~45 volume calls per fade, so throttle them for a future Connect driver.
- UI: the Player error/note is never cleared. Start corrections show immediately though they apply next time. The Review comment saves on each keystroke. `endOtherActive` runs before the new session's save is confirmed.
- Tests: `timingStats` edge cases (interrupted/null). Store item-shape validation on corrupt data.

### Selection and ordering (tune after real sets)
- Tag checks are case-sensitive in places. Upstream lowercases everything, so the risk is low.
- 2-opt recomputes the full path cost per candidate (O(n³) per pass). It is bounded by the 2 s cap, but blocks the main thread. Use deltas or a Web Worker if sets grow.
- `bpmCost` has no guard for tolerance ≤ 0.02 or a BPM of 0.
- Tests lack a threshold-boundary case for the 0.5 mood mean and a start-track rule test.
- The I2 refill re-runs ordering each round, which can take a few seconds on long sets.

### Data
- Tempo: playlists centred near 180 BPM fold unstably (some readings stay ~177, some fold to ~90), and playlists above 180 BPM (hardcore) get a half-time centre.
- Genre notes: a house remix whose first Last.fm tag is "pop" gets «πιθανώς pop». Informational only.
- The first artist comes from `track.artists.split(", ")`, which breaks for artist names that contain ", ".
- Deezer lookups run sequentially, which is slow on big playlists.
- `onProgress` for features counts only tracks that were fetched.
- Spotify `Retry-After` wait has no upper cap.
- Last.fm load: consider caching tags in the Worker (Cache API) or running lookups 2 at a time instead of 4.
- On a Last.fm artist-fallback failure, `/tags` returns 503 even if the track-level call succeeded.

### Worker
- The token memo map is never pruned.
- `Vary: Origin` is set only for allowed origins.
- No tests for memo TTL expiry or Deezer query-string forwarding.

### UI
- Result table has no styling.
- Number inputs can't be cleared while typing. Genre family headings show raw English keys. Radio group names are fixed.
- The «Δοκίμασε ξανά» button also shows on the Saved 403 error, where retrying can't help.
- The Setup input lacks an `aria-label`. `set/clearClientId` don't guard against localStorage throwing. «Αλλαγή Client ID» appears to do nothing when the `VITE_SPOTIFY_CLIENT_ID` dev default is set.

### Spec gaps for later plans
- Manually including no-data tracks (spec §5.4).
- A "check spec" screen (spec §6.3), which belongs with free text in Phase 3.
- GitHub Actions: `configure-pages@v5` and `upload-artifact` still target Node 20. Bump the versions when newer majors ship.
