# Set Player με κοψίματα και feedback: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ένας player στον browser παίζει ένα αποθηκευμένο set με κοψίματα (start→end ανά track, fade, χωρίς επικάλυψη). Παράλληλα συλλέγει ζωντανό feedback και feedback μετά το set, κρατά διορθώσεις ±1 φράση ανά track και εξάγει ένα αρχείο JSON για ανάλυση.

**Architecture:** Η λογική ζει σε καθαρές συναρτήσεις στο `src/player/` με tests:
- `cues.ts`: ποια σημεία ισχύουν για κάθε track
- `store.ts`: αποθήκευση
- `feedback.ts`: session, ψήφοι, εξαγωγή
- `engine.ts`: εκτελεστής set πάνω σε ένα interface `PlaybackDriver`, με ψεύτικο ρολόι για tests

Ο οδηγός του Web Playback SDK (`src/spotify/sdkDriver.ts`) υλοποιεί το `PlaybackDriver`. Ένας οδηγός Spotify Connect θα προστεθεί αργότερα χωρίς αλλαγές στον engine. Οι οθόνες React (`Player`, `Review`, `Sets`) είναι λεπτές και καλούν τα παραπάνω.

**Tech Stack:** React 19, TypeScript 7, Vite 8, Vitest 5 (happy-dom για localStorage), Spotify Web Playback SDK, Spotify Web API.

**Spec:** `docs/superpowers/specs/2026-12-12-set-player-design.md` (και το βασικό `docs/superpowers/specs/2026-11-08-spotify-mix-design.md`).

## Global Constraints
- **Ποτέ δύο tracks ταυτόχρονα.** Η ένταση φτάνει στο ~0 (≤ 0.01) πριν ξεκινήσει το επόμενο track. Στη συσκευή παίζει πάντα ένα track.
- Δεν αγγίζουμε υπάρχουσες playlists ή τη βιβλιοθήκη. Δεν χρησιμοποιούμε ανεπίσημα APIs.
- Fade-out: προεπιλογή **900 ms**, ρυθμιζόμενο, και **τελειώνει ακριβώς στο `end`**. Fade-in: **200 ms**, ξεκινά στο `start`.
- Ακρίβεια: |πραγματικό − σχεδιασμένο| ≤ **250 ms** ανά κόψιμο. Κενό ανάμεσα στα tracks: στόχος **< 300 ms**.
- Φράση = **16 bars** (`GRID_BARS`), bar = 240/BPM. Ελάχιστο τμήμα **64 bars**.
- Διόρθωση = ακέραια μετατόπιση σε φράσεις **σε σχέση με το σημείο του κανόνα**, χωριστά για αρχή και τέλος. Δεν ισχύει σε `cutStyle: "full"` ούτε σε track χωρίς BPM.
- Τα δεδομένα μένουν μόνο σε localStorage, με κλειδιά που έχουν έκδοση. Έως **30** sessions.
- Εξαγωγή: `spotify-mix-feedback-YYYY-MM-DD.json` (τοπική ημερομηνία), `schemaVersion: 1`.
- Το UI είναι στα ελληνικά. Το UI λέει καθαρά: «Το tab είναι η συσκευή: αν κλείσει, η μουσική σταματά.»
- Έλεγχοι: `npm test` και `npm run typecheck` περνούν στο τέλος κάθε task.

## Review Focus
1. **Track χωρίς BPM ή set με στυλ «ολόκληρα»:** τα κουμπιά διόρθωσης είναι ανενεργά και το track παίζει όπως σχεδιάστηκε (test στο Task 1).
2. **Το track τελειώνει πριν από το σχεδιασμένο `end`** (end = διάρκεια, ή το Spotify σταματά/κάνει παύση στο 0): ο engine προχωρά στο επόμενο και δεν κολλάει (test στο Task 4).
3. **Ο χρήστης αλλάζει track ή συσκευή από άλλη εφαρμογή Spotify:** αν το track ανήκει στο set, ο engine συνεχίζει από εκεί. Αν όχι, σταματά να κόβει, δεν αγγίζει την αναπαραγωγή και το δείχνει (tests στο Task 4).
4. **Αποτυχία κλήσης play (δίκτυο ή 5xx):** μία επανάληψη. Μετά καταγράφει σφάλμα και πάει στο επόμενο track, χωρίς να σταματήσει το set (test στο Task 4).
5. **Γεμάτο ή μπλοκαρισμένο localStorage:** οι εγγραφές επιστρέφουν `false` και το UI δείχνει προειδοποίηση με πρόταση εξαγωγής. Δεν χάνεται τίποτα σιωπηλά (test στο Task 2).

---

### Task 1: Ισχύοντα σημεία κοψίματος (`cues.ts`)

**Files:**
- Create: `src/player/cues.ts`, `src/player/cues.test.ts`
- Modify: `src/mix/music.ts` (export `CLUB_LEAD_IN_BARS`)
- Modify: `src/data/sets.ts` (`SavedItem.durationSec?: number`, το `toSavedSet` το γεμίζει από `track.durationSec`. Νέα `setPlaylistUrl(id: string, url: string): boolean`)
- Modify: `src/data/sets.test.ts` (το `durationSec` αποθηκεύεται, `setPlaylistUrl`)
- Commit και το spec: `docs/superpowers/specs/2026-12-12-set-player-design.md`

**Interfaces:**
- Consumes: `Segment`, `GRID_BARS`, `barSeconds` από `src/mix/music.ts`. `SavedSet`, `SavedItem` από `src/data/sets.ts`. `CutStyle` από `src/mix/spec.ts`.
- Produces:
  - `MIN_SEGMENT_BARS = 64`
  - `interface Correction { startPhrases: number; endPhrases: number }`
  - `interface PlayItem { id: string; uri: string; name: string; artists: string; bpm: number | null; camelot: string | null; energy: number | null; durationSec: number; planned: Segment; segment: Segment }` (`planned` = του set, `segment` = μετά τη διόρθωση)
  - `canCorrect(bpm: number | null, cutStyle: CutStyle): boolean`
  - `effectiveSegment(planned: Segment, bpm: number | null, durationSec: number, cutStyle: CutStyle, c?: Correction): Segment`
  - `toPlayItems(set: SavedSet, corrections: Record<string, Correction>): PlayItem[]`. Αν λείπει το `durationSec` (παλιά sets), χρησιμοποιεί `planned.endSec`.

- [ ] **Step 1: Γράψε τα failing tests** στο `src/player/cues.test.ts`. Φράση στα 120 BPM = 16 × 2 s = 32 s. Ελάχιστο = 64 × 2 = 128 s.
  - `effectiveSegment({startSec:96,endSec:320},120,400,"club",{startPhrases:1,endPhrases:-1})` → `{startSec:128,endSec:288}`
  - χωρίς διόρθωση → ίδιο με το `planned`
  - `endPhrases:+5` σε διάρκεια 400 → `endSec` = 400 (όριο διάρκειας)
  - `startPhrases:-9` → `startSec` = 0
  - διόρθωση που αφήνει τμήμα < 128 s → το `end` μένει στο `start + 128` (κόβεται στο ελάχιστο, όχι πάνω από τη διάρκεια)
  - `canCorrect(null,"club") === false`, `canCorrect(124,"full") === false`, `canCorrect(124,"fast") === true`
  - `effectiveSegment` με `bpm:null` ή `"full"` επιστρέφει το `planned` ανέγγιχτο, ακόμα κι αν δοθεί διόρθωση
  - `toPlayItems` εφαρμόζει τη διόρθωση από το map με βάση το `id` και κρατά το `planned`

- [ ] **Step 2: Τρέξε** `npx vitest run src/player/cues.test.ts`. Αναμένεται: FAIL (λείπει το module).
- [ ] **Step 3: Υλοποίησε το `cues.ts`.** Σειρά: εφάρμοσε τις μετατοπίσεις → clamp στο [0, διάρκεια] → αν το μήκος < ελάχιστο, `end = min(διάρκεια, start + ελάχιστο)`, και αν ακόμα δεν χωράει, `start = max(0, end − ελάχιστο)`.
- [ ] **Step 4:** Πρόσθεσε `durationSec` και `setPlaylistUrl` στο `sets.ts`, με tests (το `setPlaylistUrl` επιστρέφει `false` για άγνωστο id ή αποτυχία εγγραφής).
- [ ] **Step 5: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 6: Commit** `feat(player): effective cue points with phrase corrections` (μαζί με το spec).

---

### Task 2: Αποθήκευση διορθώσεων και sessions (`store.ts`)

**Files:**
- Create: `src/player/store.ts`, `src/player/store.test.ts` (`// @vitest-environment happy-dom`)

**Interfaces:**
- Consumes: `Correction` (Task 1). `Session` (ο τύπος ορίζεται εδώ, και τον χρησιμοποιεί το Task 3).
- Produces:
  - Κλειδιά: `sm.corrections.v1`, `sm.sessions.v1`
  - `type Reason = "in-early" | "in-late" | "out-early" | "out-late" | "wrong-track" | "bad-order" | "other"`
  - `interface TransitionRecord { index: number; fromId: string; toId: string; plannedEndSec: number; actualOutSec: number | null; plannedStartSec: number; actualInSec: number | null; gapMs: number | null; at: number; skipped: boolean; interrupted: boolean; vote: "up" | "down" | null; reasons: Reason[]; comment: string }` (`index` = θέση του B στο set)
  - `interface CorrectionEvent { at: number; trackId: string; point: "start" | "end"; fromPhrases: number; toPhrases: number }`
  - `interface Session { id: string; setId: string; setName: string; startedAt: number; endedAt: number | null; status: "active" | "ended"; currentIndex: number; transitions: TransitionRecord[]; corrections: CorrectionEvent[]; errors: { at: number; message: string }[]; exportedAt: number | null }`
  - `loadCorrections(): Record<string, Correction>`
  - `adjustCorrection(trackId: string, point: "start" | "end", delta: 1 | -1): { ok: boolean; from: number; to: number }`
  - `listSessions(): Session[]` (πιο πρόσφατο πρώτο)
  - `loadSession(id: string): Session | null`
  - `saveSession(s: Session): boolean`. Κρατά τα 30 πιο πρόσφατα κατά `startedAt` και πετά πρώτα τα παλιότερα **εξαγμένα** ή ολοκληρωμένα.
  - `findResumable(): Session | null` (το πιο πρόσφατο με `status: "active"`)
  - `unexportedCount(): number`

- [ ] **Step 1: Γράψε τα failing tests:**
  - `adjustCorrection("t1","end",-1)` δύο φορές → `loadCorrections().t1` είναι `{startPhrases:0,endPhrases:-2}` και το δεύτερο αποτέλεσμα είναι `{ok:true,from:-1,to:-2}`
  - `saveSession`/`loadSession` κάνουν round-trip
  - 31 sessions → μένουν 30 και φεύγει πρώτα ένα εξαγμένο ή ολοκληρωμένο, όχι το active
  - `findResumable()` επιστρέφει το active και `null` όταν όλα είναι `ended`
  - όταν το `localStorage.setItem` πετάει εξαίρεση (`vi.spyOn(Storage.prototype,"setItem")`): `saveSession` → `false` και `adjustCorrection` → `ok:false`
  - χαλασμένο JSON στο κλειδί → `listSessions()` επιστρέφει `[]` χωρίς εξαίρεση
- [ ] **Step 2: Τρέξε** `npx vitest run src/player/store.test.ts`. Αναμένεται: FAIL.
- [ ] **Step 3: Υλοποίησε το `store.ts`** με το ίδιο μοτίβο `read()` με try/catch που χρησιμοποιεί το `src/data/sets.ts`.
- [ ] **Step 4: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 5: Commit** `feat(player): local store for corrections and sessions`

---

### Task 3: Session, feedback και εξαγωγή (`feedback.ts`)

**Files:**
- Create: `src/player/feedback.ts`, `src/player/feedback.test.ts`

**Interfaces:**
- Consumes: `Session`, `TransitionRecord`, `Reason`, `CorrectionEvent` (Task 2). `SavedSet` (sets.ts). `Correction` (Task 1). `TransitionTiming` (Task 4: ο τύπος ορίζεται **εδώ** και το Task 4 τον κάνει import).
- Produces (όλα καθαρά, επιστρέφουν νέο αντικείμενο):
  - `interface TransitionTiming { index: number; fromId: string; toId: string; plannedEndSec: number; actualOutSec: number | null; plannedStartSec: number; actualInSec: number | null; gapMs: number | null; skipped: boolean; interrupted: boolean }`
  - `newSession(set: SavedSet, id: string, now: number): Session`
  - `addTransition(s: Session, t: TransitionTiming, now: number): Session`
  - `voteLast(s: Session, vote: "up" | "down"): Session` (αλλάζει την ψήφο της τελευταίας μετάβασης· τίποτα αν δεν υπάρχει μετάβαση)
  - `updateTransition(s: Session, index: number, patch: Partial<Pick<TransitionRecord, "vote" | "reasons" | "comment">>): Session`
  - `addCorrectionEvent(s: Session, e: CorrectionEvent): Session`
  - `addError(s: Session, message: string, now: number): Session`
  - `setPosition(s: Session, index: number): Session`
  - `endSession(s: Session, now: number): Session`
  - `RULES` = `{ version: "rules-1", gridBars, segmentBars, clubLeadInBars, minSegmentBars, fadeOutMs: 900, fadeInMs: 200 }`, με τιμές από τις σταθερές της εφαρμογής (όχι αντίγραφα αριθμών)
  - `timingStats(ts: TransitionRecord[]): { count: number; outErrMsP50: number | null; outErrMsMax: number | null; gapMsP50: number | null; gapMsMax: number | null; withinTarget: number }`. Αγνοεί τα `skipped`/`interrupted` και όσα έχουν `null` τιμές. `withinTarget` = πόσα έχουν |out err| ≤ 250 **και** gap < 300.
  - `buildExport(sessions: Session[], sets: SavedSet[], corrections: Record<string, Correction>, now: number): FeedbackExport` με `{ schemaVersion: 1, exportedAt, rules: RULES, corrections, sessions: [{ ...session, set: SavedSet | null, stats }] }`
  - `exportFilename(now: Date): string` (τοπική ημερομηνία)

- [ ] **Step 1: Γράψε τα failing tests:**
  - `voteLast` αλλάζει μόνο την τελευταία μετάβαση και ένα δεύτερο πάτημα αντικαθιστά την ψήφο
  - `updateTransition(s, 3, {reasons:["in-early","bad-order"], comment:"x"})` αλλάζει μόνο τη μετάβαση με `index` 3
  - `timingStats` για out errors [100, −200, 400] ms και gaps [150, 250, 500] → `count:3`, `outErrMsMax:400`, `gapMsMax:500`, `withinTarget:2`· μια μετάβαση `skipped` δεν μετράει
  - `buildExport` έχει `schemaVersion:1`, `rules.gridBars === 16`, `rules.minSegmentBars === 64`, και το `set` κάθε session το βρίσκει με βάση το `setId` (ή `null` αν λείπει)
  - `exportFilename(new Date(2026,11,12,23,30))` → `"spotify-mix-feedback-2026-12-12.json"`
- [ ] **Step 2: Τρέξε** `npx vitest run src/player/feedback.test.ts`. Αναμένεται: FAIL.
- [ ] **Step 3: Υλοποίησε το `feedback.ts`.**
- [ ] **Step 4: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 5: Commit** `feat(player): session feedback model and JSON export`

---

### Task 4: Εκτελεστής set (`engine.ts`)

**Files:**
- Create: `src/player/engine.ts`, `src/player/engine.test.ts`, `src/player/fakes.ts` (ψεύτικο ρολόι και οδηγός, μόνο για tests)

**Interfaces:**
- Consumes: `PlayItem` (Task 1), `TransitionTiming` (Task 3).
- Produces:
  - `interface PlaybackState { uri: string | null; positionMs: number; paused: boolean }`
  - `interface PlaybackDriver { play(uri: string, positionMs: number): Promise<void>; setVolume(v: number): Promise<void>; state(): Promise<PlaybackState | null>; pause(): Promise<void>; resume(): Promise<void> }` (`v` στο 0..1)
  - `interface Clock { now(): number; sleep(ms: number): Promise<void> }` και `realClock: Clock`
  - `interface EngineOptions { volume: number; fadeOutMs: number; fadeInMs: number; clock?: Clock; startIndex?: number; onTrack?(index: number): void; onProgress?(index: number, positionSec: number): void; onTransition?(t: TransitionTiming): void; onError?(message: string): void; onDesync?(kind: "jumped" | "foreign", index: number | null): void; onEnd?(): void }`
  - `interface SetController { stop(): void; pause(): Promise<void>; resume(): Promise<void>; skip(): void; setEnd(index: number, endSec: number): void; readonly latencyMs: number }`
  - `runSet(driver: PlaybackDriver, items: PlayItem[], opts: EngineOptions): SetController`

**Αλγόριθμος ανά item** (ό,τι δεν ορίζουν τα tests):
1. Αν το track δεν έχει ήδη ξεκινήσει νωρίτερα (prefire), κάνε `setVolume(0)` και μετά `play(uri, start)`. Μέτρησε την καθυστέρηση: χρόνος από την κλήση ως το πρώτο `state()` με το σωστό `uri`, `!paused` και θέση που προχωρά. Η εκτίμηση `latencyMs` είναι η διάμεσος των τελευταίων 5 μετρήσεων, αρχική τιμή 300.
2. Όταν το track ακουστεί: `actualInSec` = θέση εκείνη τη στιγμή. Fade-in από την τρέχουσα ένταση στο `volume` σε `fadeInMs`.
3. Polling του `state()`: κάθε 100 ms, και κάθε 20 ms όταν μένουν < 1,5 s ως το `end`.
4. Fade-out: όταν μένουν ≤ `fadeOutMs`, κατέβαζε την ένταση γραμμικά, υπολογίζοντας από τον **πραγματικό** χρόνο που μένει, ώστε να φτάσει 0 στο `end`. `actualOutSec` = θέση τη στιγμή που η ένταση γίνεται 0.
5. Prefire: όταν μένουν ≤ `latencyMs` ως το `end` **και** η ένταση είναι ήδη ≤ 0.01 (αν όχι, ρίξ' την στο 0 εκείνη τη στιγμή), κάλεσε `play` για το επόμενο. `gapMs` = (πρώτη φορά που ακούγεται το B) − (στιγμή που το A έφτασε στο `end` ή στο 0). Μπορεί να είναι αρνητικό.
6. Τέλος track πριν από το `end`: αν το `state()` δείχνει το ίδιο `uri` με `paused` και θέση 0, ή θέση ≥ διάρκεια − 0,5 s, θεώρησέ το «έφτασε στο end».
7. Desync: `state().uri` ≠ τρέχον. Αν είναι άλλο item του set, `onDesync("jumped", j)` και συνέχισε από εκείνο. Αλλιώς `onDesync("foreign", null)`, και ο engine σταματά χωρίς άλλες κλήσεις στον driver.
8. Το `skip()` κάνει γρήγορο fade-out (150 ms) και καταγράφει μετάβαση με `skipped:true`. Το `setEnd` αλλάζει το `end` του item· αν είναι το τρέχον, ισχύει αμέσως. Το `pause`/`resume` παγώνει τη λογική κοψίματος.
9. Αποτυχία `play`: μία επανάληψη μετά από 500 ms. Αν αποτύχει ξανά, `onError(...)` και πήγαινε στο επόμενο item.

- [ ] **Step 1: Γράψε το `fakes.ts`:** `FakeClock` (το `sleep` προχωρά τον εικονικό χρόνο αμέσως) και `FakeDriver(clock, { latencyMs, failPlays?, endAtSec? })`, που προσομοιώνει θέση = start + (now − startedAt) και καταγράφει κάθε `play` και κάθε `setVolume` με χρονοσφραγίδα.
- [ ] **Step 2: Γράψε τα failing tests** (items A: 10–40 s και B: 20–50 s, διάρκεια 300 s, latency 200 ms):
  - `plays each item from its start`: `driver.plays` = `[{uri:A,positionMs:10000},{uri:B,positionMs:20000}]`
  - `never overlaps`: τη στιγμή που ακούγεται για πρώτη φορά το B, η τελευταία τιμή έντασης πριν από αυτό είναι ≤ 0.01, και η ένταση φτάνει 0 όταν η θέση του A είναι μέσα σε ±250 ms από τα 40 s
  - `reports timing within target`: `onTransition` με |actualOutSec − 40| ≤ 0.25 και `gapMs` < 300
  - `adapts to slow devices`: latency 600 ms → η δεύτερη μετάβαση (3 items) έχει `gapMs` < 300
  - `setEnd applies to the current track`: `setEnd(0, 30)` στα 15 s → το A σβήνει στα 30 s ±0,25
  - `moves on when a track ends early`: `endAtSec` 35 για το A → το B ξεκινά και καλείται το `onEnd`
  - `jumps when the user picks another set track` και `stops on a foreign track` (μετά το `foreign` δεν γίνεται καμία κλήση `play` ή `setVolume`)
  - `retries a failed play once, then skips`: `failPlays:{B:2}` → δύο απόπειρες για το B, ένα `onError`, το C παίζει
  - `skip records a skipped transition`
- [ ] **Step 3: Τρέξε** `npx vitest run src/player/engine.test.ts`. Αναμένεται: FAIL.
- [ ] **Step 4: Υλοποίησε το `engine.ts`** σύμφωνα με τον αλγόριθμο.
- [ ] **Step 5: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 6: Commit** `feat(player): device-agnostic set engine with timing guard`

---

### Task 5: Οδηγός Web Playback SDK και καθάρισμα του spike

**Files:**
- Create: `src/spotify/sdkDriver.ts`
- Modify: `src/spotify/player.ts` (μένουν μόνο τα `loadSdk`/`createPlayer`· αφαιρούνται τα `runSet`, `fade`, `SetItem`, `RunOptions`)
- Delete: `src/components/PlayerTest.tsx`
- Modify: `src/App.tsx` (αφαιρείται η καρτέλα «Δοκιμή player»· στο Task 6 μπαίνει η νέα πλοήγηση)

**Interfaces:**
- Consumes: `PlaybackDriver`, `PlaybackState` (Task 4). `createPlayer`, `BrowserPlayer` (player.ts). `playOnDevice` (api.ts).
- Produces: `getBrowserDriver(): Promise<PlaybackDriver>`. Είναι singleton: μία συσκευή «Spotify Mix» ανά tab, και επαναχρησιμοποιείται από το Player και το Review. Το `state()` βγαίνει από το `getCurrentState()`, με θέση = `position + (Date.now() − timestamp)` όταν παίζει, και `uri` = `track_window.current_track.uri`.

- [ ] **Step 1: Υλοποίησε το `sdkDriver.ts`** και κάνε το καθάρισμα.
- [ ] **Step 2: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS, χωρίς αναφορές στο `PlayerTest` ή στο παλιό `runSet` (`grep -rn "PlayerTest\|runSet(bp" src` χωρίς αποτελέσματα).
- [ ] **Step 3: Commit** `refactor(player): SDK driver behind PlaybackDriver; remove spike`

---

### Task 6: Οθόνη Player και «Παίξε το set»

**Files:**
- Create: `src/components/Player.tsx`
- Modify: `src/components/Result.tsx` (κουμπί «Παίξε το set». Αποθηκεύει το set με `saveSet` αν δεν έχει αποθηκευτεί, και κρατά το `savedId`. Το `create()` χρησιμοποιεί το `setPlaylistUrl` όταν υπάρχει ήδη `savedId`, ώστε να μη δημιουργείται διπλό set)
- Modify: `src/App.tsx` (state `view`: `new` | `result` | `sets` | `player{setId, sessionId?}` | `review{sessionId}`· καρτέλες «Νέο set» και «Sets»)
- Modify: `src/styles.css` (μεγάλα κουμπιά 👍/👎, τουλάχιστον 64 px)

**Interfaces:**
- Consumes: `loadSet` (sets.ts), `toPlayItems`, `canCorrect`, `effectiveSegment` (Task 1), store (Task 2), feedback (Task 3), `runSet` (Task 4), `getBrowserDriver` (Task 5).
- Produces: `<Player setId: string; sessionId?: string; onEnd(sessionId: string): void />`

**Συμπεριφορά** (spec §7.1–7.4):
- Νέο session (`newSession` + `saveSession`), ή συνέχιση ενός υπάρχοντος από το `currentIndex` του (με `startIndex`).
- Μετά από κάθε αλλαγή (μετάβαση, ψήφος, διόρθωση, σφάλμα, θέση): `saveSession`. Αν επιστρέψει `false`, εμφανίζεται μόνιμη προειδοποίηση «Δεν αποθηκεύεται το feedback: κατέβασέ το τώρα.» με κουμπί εξαγωγής.
- Η οθόνη δείχνει: τρέχον και επόμενο track, θέση, τμήμα, αντίστροφη μέτρηση ως το κόψιμο, Παύση / Επόμενο / Τέλος, 👍/👎 για την τελευταία μετάβαση (ανενεργά πριν από την πρώτη), Διόρθωση αρχής/τέλους ±1 φράση (ανενεργή όταν `!canCorrect`). Η διόρθωση τέλους καλεί `controller.setEnd`. Πάντα φαίνεται η σημείωση για το tab.
- Το `onDesync("foreign")` δείχνει: «Παίζει κάτι εκτός set. Τα κοψίματα σταμάτησαν.» με κουμπί «Συνέχισε το set».
- Τέλος (`onEnd` ή κουμπί): `endSession` και `onEnd(sessionId)`, που ανοίγει το Review.

- [ ] **Step 1: Υλοποίησε τα παραπάνω.**
- [ ] **Step 2: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 3: Χειροκίνητος έλεγχος** (`npm run dev`, http://127.0.0.1:5173/, λογαριασμός Premium): φτιάξε ένα set ~20′ σε στυλ «fast» → «Παίξε το set» → άκουσε 3 μεταβάσεις, χωρίς επικάλυψη και με fade που κλείνει στο σημείο. Πάτα 👍/👎 και μια διόρθωση τέλους. Κάνε reload στη μέση και έλεγξε ότι προτείνεται συνέχιση (η πρόταση συνέχισης έρχεται στο Task 7). Ο έλεγχος ήχου θέλει τον χρήστη: κατέγραψε τι ελέγχθηκε.
- [ ] **Step 4: Commit** `feat(player): live set player with votes and corrections`

---

### Task 7: Αξιολόγηση, ιστορικό Sets, συνέχιση και εξαγωγή

**Files:**
- Create: `src/components/Review.tsx`, `src/components/Sets.tsx`, `src/components/download.ts` (`downloadJson(filename: string, data: unknown): void` με Blob και `<a download>`)
- Modify: `src/App.tsx` (σύνδεση των views· κατά την εκκίνηση, αν το `findResumable()` βρει session, εμφανίζεται μπάρα «Συνέχισε το set “…” από το track N» και «Κλείσε το»· το κλείσιμο καλεί `endSession`)

**Interfaces:**
- Consumes: store (Task 2), feedback (Task 3), `runSet` (Task 4), `getBrowserDriver` (Task 5), `listSets`/`loadSet` (sets.ts), `PlayItem` (Task 1).
- Produces: `<Review sessionId />` και `<Sets onPlay(setId) onReview(sessionId) />`

**Συμπεριφορά** (spec §7.5–7.7):
- **Review:** μία γραμμή ανά μετάβαση: A → B, BPM, Camelot και ενέργεια των δύο, σημεία, χρονισμός (σφάλμα σε ms, κενό) με σήμανση εκτός στόχου, 👍/👎 προσυμπληρωμένα, αιτίες με checkboxes (ετικέτες: μπήκε νωρίς · μπήκε αργά · βγήκε νωρίς · βγήκε αργά · δεν ταιριάζει στη διάθεση · κακή σειρά · άλλο), σχόλιο. Κάθε αλλαγή → `updateTransition` + `saveSession`. Πάνω από τη λίστα φαίνεται η σύνοψη `timingStats`.
- **«Ξανάκου τη μετάβαση»:** `runSet` με δύο items: A από `end − 15` ως `end`, και B από `start` ως `start + 15`, χωρίς καταγραφή σε session.
- **Sets:** λίστα με `listSets()` και κουμπί «Παίξε» σε κάθε set, και λίστα sessions (ημερομηνία, set, μεταβάσεις, 👍/👎, εξαγωγή ή όχι) με κουμπί «Αξιολόγηση». Κουμπί «Κατέβασε feedback» = `buildExport(όλα τα sessions)` + `downloadJson(exportFilename(new Date()), …)`, και μετά βάζει `exportedAt` στα sessions. Εμφανίζει «N sessions δεν έχουν εξαχθεί» όταν `unexportedCount() > 0`.

- [ ] **Step 1: Υλοποίησε τα παραπάνω.**
- [ ] **Step 2: Τρέξε** `npm test && npm run typecheck`. Αναμένεται: PASS.
- [ ] **Step 3: Χειροκίνητος έλεγχος:** τέλος set → Review → αιτίες και σχόλιο → reload → είναι όλα εκεί. Λειτουργεί το «Ξανάκου». Το «Κατέβασε feedback» δίνει αρχείο με `schemaVersion: 1`, σωστό όνομα και τα sessions. Reload στη μέση του set → η μπάρα συνέχισης συνεχίζει στο ίδιο session.
- [ ] **Step 4: Commit** `feat(player): review screen, sets history, resume and feedback export`

---

### Task 8: Τεκμηρίωση και δοκιμή αντοχής

**Files:**
- Modify: `README.md` (πώς παίζεις ένα set, πώς δίνεις και εξάγεις feedback, ότι το tab είναι η συσκευή)
- Modify: `CLAUDE.md` («Current state»: Phase 2 player σε browser· «Next»: οδηγός Connect, Claude API μόνο αν χρειαστεί)
- Modify: `docs/BACKLOG.md` (νέα απόφαση: browser αντί για Connect ως κύρια συσκευή, και το κόστος αν είναι λάθος· ανοιχτά θέματα που μένουν)

- [ ] **Step 1:** Ενημέρωσε τα τρία αρχεία.
- [ ] **Step 2: Δοκιμή αντοχής** (με τον χρήστη): set ≥ 2 ωρών με το tab στο παρασκήνιο. Μετά εξαγωγή, και έλεγχος στο αρχείο ότι το `withinTarget` είναι ≥ 95% των μεταβάσεων. Γράψε τα νούμερα (διάμεσο και μέγιστο σφάλμα, κενό) στο README.
- [ ] **Step 3: Commit** `docs: set player usage, state and decisions`
