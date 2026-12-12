import { useEffect, useRef, useState } from "react";
import { loadSet, type SavedSet } from "../data/sets";
import { canCorrect, effectiveSegment, toPlayItems, type PlayItem } from "../player/cues";
import { cutText, enterText } from "../player/display";
import { runSet, type SetController } from "../player/engine";
import {
  addCorrectionEvent,
  addError,
  addTransition,
  buildExport,
  endSession,
  exportFilename,
  newSession,
  setPosition,
  voteLast,
} from "../player/feedback";
import {
  adjustCorrection,
  endOtherActive,
  loadCorrections,
  loadFade,
  loadSession,
  saveFade,
  saveSession,
  wouldEvictUnexported,
  type FadeSettings,
  type Session,
} from "../player/store";
import { getBrowserDriver } from "../spotify/sdkDriver";
import { downloadJson, exportAllFeedback } from "./download";
import { mmss } from "./format";

const SET_VOLUME = 0.8;

/** Why the engine halted mid-set; each shows «Συνέχισε το set». */
type Halt = "foreign" | "lost" | "stall";
const HALT_TEXT: Record<Halt, string> = {
  foreign: "Παίζει κάτι εκτός set. Τα κοψίματα σταμάτησαν.",
  lost: "Η αναπαραγωγή δεν είναι πια σε αυτό το tab (π.χ. πήγε σε άλλη συσκευή). Τα κοψίματα σταμάτησαν.",
  stall: "Η αναπαραγωγή σταμάτησε: 3 tracks στη σειρά δεν ξεκίνησαν (πρόβλημα σύνδεσης;).",
};

interface Props {
  setId: string;
  sessionId?: string;
  onEnd(sessionId: string): void;
  onExit(): void; // leave without a session (failed start)
}

export function Player({ setId, sessionId, onEnd, onExit }: Props) {
  const [set, setSet] = useState<SavedSet | null>(null);
  const [items, setItems] = useState<PlayItem[]>([]);
  const [index, setIndex] = useState(-1);
  const [pos, setPos] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [vote, setVote] = useState<"up" | "down" | null>(null);
  const [lastPair, setLastPair] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [initFailed, setInitFailed] = useState(false);
  const [halted, setHalted] = useState<Halt | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const [starting, setStarting] = useState(true);
  const [evictWarn, setEvictWarn] = useState(false);
  const [fade, setFadeState] = useState<FadeSettings>(loadFade);
  const fadeRef = useRef(fade);

  const ctl = useRef<SetController | null>(null);
  const sess = useRef<Session | null>(null);
  const itemsRef = useRef<PlayItem[]>([]);
  const indexRef = useRef(-1);
  const setRef = useRef<SavedSet | null>(null);
  const driverRef = useRef<Awaited<ReturnType<typeof getBrowserDriver>> | null>(null);
  const finished = useRef(false);
  const evictGo = useRef<(() => void) | null>(null); // continues past the eviction warning
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  function commit(update: (s: Session) => Session) {
    // After finish the Review screen owns the session: late engine callbacks must not overwrite it.
    if (!sess.current || finished.current) return;
    sess.current = update(sess.current);
    if (!saveSession(sess.current)) setNotSaved(true);
  }

  function finish() {
    if (finished.current || !sess.current) return;
    ctl.current?.stop();
    commit((s) => endSession(s, Date.now()));
    finished.current = true;
    onEndRef.current(sess.current.id);
  }

  function changeFade(f: FadeSettings) {
    setFadeState(f);
    fadeRef.current = f;
    saveFade(f);
    ctl.current?.setFade(f.outMs, f.inMs);
  }

  function start(startIndex: number) {
    const driver = driverRef.current;
    if (!driver) return;
    ctl.current?.stop();
    setHalted(null);
    setPaused(false);
    ctl.current = runSet(driver, itemsRef.current, {
      volume: SET_VOLUME,
      fadeOutMs: fadeRef.current.outMs,
      fadeInMs: fadeRef.current.inMs,
      startIndex,
      onTrack: (i) => {
        indexRef.current = i;
        setIndex(i);
        setPos(null);
        commit((s) => setPosition(s, i));
      },
      onProgress: (i, sec) => {
        if (i === indexRef.current) setPos(sec);
      },
      onTransition: (t) => {
        const its = itemsRef.current;
        setLastPair(`${its[t.index - 1]?.name ?? "?"} → ${its[t.index]?.name ?? "?"}`);
        setVote(null);
        commit((s) => addTransition(s, t, Date.now()));
      },
      onError: (m) => {
        setError(m);
        commit((s) => addError(s, m, Date.now()));
      },
      onDesync: (kind) => {
        if (kind === "jumped") setNote("Ακολουθώ το track που διάλεξες.");
        else setHalted(kind);
      },
      onStall: () => setHalted("stall"),
      onPausedChange: setPaused,
      onEnd: finish,
    });
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = loadSet(setId);
      if (!loaded) throw new Error("Το set δεν βρέθηκε.");
      let session: Session | null = null;
      if (sessionId) {
        session = loadSession(sessionId);
        if (!session) throw new Error("Η συνεδρία δεν βρέθηκε.");
      }
      const play = toPlayItems(loaded, loadCorrections());
      if (!session && wouldEvictUnexported()) {
        // Design §7.7: warn before a new session pushes out one that was never exported.
        setEvictWarn(true);
        await new Promise<void>((go) => (evictGo.current = go));
        evictGo.current = null;
        if (cancelled) return;
        setEvictWarn(false);
      }
      const driver = await getBrowserDriver();
      if (cancelled) return;
      session ??= newSession(loaded, crypto.randomUUID(), Date.now());
      endOtherActive(session.id, Date.now());
      sess.current = session;
      if (!saveSession(session)) setNotSaved(true);
      setRef.current = loaded;
      itemsRef.current = play;
      driverRef.current = driver;
      setSet(loaded);
      setItems(play);
      setStarting(false);
      start(Math.min(session.currentIndex, play.length - 1));
    })().catch((e) => {
      if (!cancelled) {
        setStarting(false);
        setInitFailed(true);
        setError(String(e instanceof Error ? e.message : e));
      }
    });
    return () => {
      cancelled = true;
      evictGo.current?.();
      ctl.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setId, sessionId]);

  function correct(point: "start" | "end", delta: 1 | -1) {
    const i = indexRef.current;
    const item = itemsRef.current[i];
    const loaded = setRef.current;
    if (!item || !loaded) return;
    const r = adjustCorrection(item.id, point, delta);
    if (!r.ok) {
      setError("Η διόρθωση δεν αποθηκεύτηκε (γεμάτος χώρος).");
      return;
    }
    commit((s) =>
      addCorrectionEvent(s, { at: Date.now(), trackId: item.id, point, fromPhrases: r.from, toPhrases: r.to }),
    );
    const seg = effectiveSegment(item.planned, item.bpm, item.durationSec, loaded.spec.cutStyle, loadCorrections()[item.id]);
    const updated = itemsRef.current.map((it, k) => (k === i ? { ...it, segment: seg } : it));
    itemsRef.current = updated;
    setItems(updated);
    if (point === "end") ctl.current?.setEnd(i, seg.endSec);
  }

  function exportAllAndGo() {
    if (!exportAllFeedback() && wouldEvictUnexported()) {
      setError("Δεν αποθηκεύτηκε η σήμανση εξαγωγής (γεμάτος χώρος).");
      return;
    }
    evictGo.current?.();
  }

  function downloadFeedback() {
    if (!sess.current || !setRef.current) return;
    downloadJson(exportFilename(new Date()), buildExport([sess.current], [setRef.current], loadCorrections(), Date.now()));
  }

  async function togglePause() {
    const c = ctl.current;
    if (!c) return;
    // The label follows the engine (onPausedChange), which also sees a resume from another app.
    if (paused) await c.resume();
    else await c.pause();
  }

  const cur = items[index];
  const next = items[index + 1];
  const allowed = !!cur && !!set && canCorrect(cur.bpm, set.spec.cutStyle);

  return (
    <section>
      <div className="card player">
        <h2>{set?.spec.name ?? "Set"}</h2>
        {evictWarn && (
          <p className="error">
            Ένα παλιό session χωρίς εξαγωγή θα σβηστεί.{" "}
            <button onClick={exportAllAndGo}>Κατέβασε feedback</button>{" "}
            <button className="ghost" onClick={() => evictGo.current?.()}>
              Συνέχισε
            </button>
          </p>
        )}
        {starting && !evictWarn && <p className="muted">Σύνδεση με το Spotify…</p>}
        {cur ? (
          <>
            <p className="now">
              ▶ <b>{cur.name}</b> <span className="muted">{cur.artists}</span>
            </p>
            <p className="muted">
              {pos !== null ? mmss(pos) : "—"} / τμήμα {mmss(cur.segment.startSec)}–{mmss(cur.segment.endSec)} ·{" "}
              {cutText(cur.segment.endSec, pos)}
            </p>
            <p className="muted">
              Επόμενο: {next ? `${next.name} — ${next.artists}, ${enterText(next.segment.startSec)}` : "τέλος του set"}
            </p>
          </>
        ) : (
          !starting && !error && <p className="muted">Ξεκινά…</p>
        )}

        <div className="row">
          <button onClick={togglePause} disabled={!cur}>
            {paused ? "▶ Συνέχεια" : "⏸ Παύση"}
          </button>
          <button className="ghost" onClick={() => ctl.current?.skip()} disabled={!cur}>
            ⏭ Επόμενο
          </button>
          {sess.current && !initFailed ? (
            <button className="ghost" onClick={finish}>
              Τέλος
            </button>
          ) : (
            <button className="ghost" onClick={onExit}>
              Πίσω
            </button>
          )}
        </div>

        {halted && (
          <p className="error">
            {HALT_TEXT[halted]}{" "}
            <button onClick={() => start(Math.max(0, indexRef.current))}>Συνέχισε το set</button>
          </p>
        )}

        <h3>Τελευταία μετάβαση{lastPair ? ` (${lastPair})` : ""}</h3>
        <div className="row">
          <button
            className={`vote${vote === "up" ? " on" : ""}`}
            aria-label="Καλή μετάβαση"
            disabled={!lastPair}
            onClick={() => {
              setVote("up");
              commit((s) => voteLast(s, "up"));
            }}
          >
            👍
          </button>
          <button
            className={`vote${vote === "down" ? " on" : ""}`}
            aria-label="Κακή μετάβαση"
            disabled={!lastPair}
            onClick={() => {
              setVote("down");
              commit((s) => voteLast(s, "down"));
            }}
          >
            👎
          </button>
        </div>

        <h3>Fade</h3>
        <div className="row">
          <label>
            Σβήσιμο ({(fade.outMs / 1000).toFixed(1)}″){" "}
            <input type="range" min={0.5} max={8} step={0.5} value={fade.outMs / 1000} onChange={(e) => changeFade({ ...fade, outMs: Number(e.target.value) * 1000 })} />
          </label>
          <label>
            Είσοδος ({(fade.inMs / 1000).toFixed(1)}″){" "}
            <input type="range" min={0} max={4} step={0.25} value={fade.inMs / 1000} onChange={(e) => changeFade({ ...fade, inMs: Number(e.target.value) * 1000 })} />
          </label>
        </div>
        <p className="muted">
          Σβήσιμο: πόσα δευτερόλεπτα πριν από το σημείο κοψίματος αρχίζει να χαμηλώνει το κομμάτι που φεύγει. Είσοδος: πόσο
          γρήγορα δυναμώνει το επόμενο. Ισχύει από την επόμενη αλλαγή και το θυμάται η εφαρμογή.
        </p>

        <h3>Διόρθωση τρέχοντος</h3>
        <div className="row">
          <span>Αρχή</span>
          <button className="ghost" disabled={!allowed} onClick={() => correct("start", -1)}>
            −1 φράση
          </button>
          <button className="ghost" disabled={!allowed} onClick={() => correct("start", 1)}>
            +1 φράση
          </button>
          <span>Τέλος</span>
          <button className="ghost" disabled={!allowed} onClick={() => correct("end", -1)}>
            −1 φράση
          </button>
          <button className="ghost" disabled={!allowed} onClick={() => correct("end", 1)}>
            +1 φράση
          </button>
        </div>
        <p className="muted">Η αρχή ισχύει την επόμενη φορά που θα παίξει το κομμάτι.</p>
        <p className="muted">⚠ Το tab είναι η συσκευή: αν κλείσει, η μουσική σταματά.</p>

        {notSaved && (
          <p className="error">
            Δεν αποθηκεύεται το feedback: κατέβασέ το τώρα.{" "}
            <button className="ghost" onClick={downloadFeedback}>
              Εξαγωγή
            </button>
          </p>
        )}
        {note && <p className="muted">{note}</p>}
        {error && <p className="error">{error}</p>}
      </div>
    </section>
  );
}
