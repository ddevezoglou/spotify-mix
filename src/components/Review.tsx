import { useEffect, useRef, useState } from "react";
import { loadSet, type SavedSet } from "../data/sets";
import { toPlayItems, type PlayItem } from "../player/cues";
import { runSet, type SetController } from "../player/engine";
import { FADE_IN_MS, FADE_OUT_MS, buildExport, exportFilename, timingStats, updateTransition } from "../player/feedback";
import { REASONS, REASON_LABELS, buildRows, replayPair, toggleReason } from "../player/review";
import { loadCorrections, loadSession, saveSession, type Session } from "../player/store";
import { getBrowserDriver } from "../spotify/sdkDriver";
import { downloadJson } from "./download";
import { mmss } from "./format";

const SET_VOLUME = 0.8;

interface Props {
  sessionId: string;
  onBack(): void;
}

export function Review({ sessionId, onBack }: Props) {
  const [session, setSession] = useState<Session | null>(() => loadSession(sessionId));
  const [set] = useState<SavedSet | null>(() => {
    const s = loadSession(sessionId);
    return s ? loadSet(s.setId) : null;
  });
  const [notSaved, setNotSaved] = useState(false);
  const [replaying, setReplaying] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ctl = useRef<SetController | null>(null);
  const token = useRef(0);

  useEffect(
    () => () => {
      token.current++;
      ctl.current?.stop();
    },
    [],
  );

  if (!session) {
    return (
      <div className="card">
        <p className="error">Η συνεδρία δεν βρέθηκε.</p>
        <button className="ghost" onClick={onBack}>
          Πίσω
        </button>
      </div>
    );
  }

  const rows = buildRows(session, set);
  const stats = timingStats(session.transitions);

  // Writes read the stored session first (read-modify-write), so they never overwrite newer data
  // with this screen's copy. The in-memory copy is the fallback when the stored one is missing.
  function patch(pos: number, p: Parameters<typeof updateTransition>[2]) {
    const cur = loadSession(sessionId) ?? session;
    if (!cur) return;
    const next = updateTransition(cur, pos, p);
    setSession(next);
    setNotSaved(!saveSession(next));
  }

  async function replay(pos: number, from: string, to: string) {
    ctl.current?.stop();
    ctl.current = null;
    const my = ++token.current;
    setError(null);
    if (replaying === pos) {
      setReplaying(null);
      return;
    }
    if (!set) return;
    const items: PlayItem[] = toPlayItems(set, loadCorrections());
    const a = items.find((i) => i.id === from);
    const b = items.find((i) => i.id === to);
    if (!a || !b) return;
    setReplaying(pos);
    try {
      const driver = await getBrowserDriver();
      if (my !== token.current) return;
      ctl.current = runSet(driver, replayPair(a, b), {
        volume: SET_VOLUME,
        fadeOutMs: FADE_OUT_MS,
        fadeInMs: FADE_IN_MS,
        onError: (m) => setError(m),
        onEnd: () => {
          if (my === token.current) setReplaying(null);
        },
      });
    } catch (e) {
      if (my === token.current) {
        setReplaying(null);
        setError(String(e instanceof Error ? e.message : e));
      }
    }
  }

  function exportOne() {
    const cur = loadSession(sessionId) ?? session;
    if (!cur) return;
    downloadJson(exportFilename(new Date()), buildExport([cur], set ? [set] : [], loadCorrections(), Date.now()));
    const next = { ...cur, exportedAt: Date.now() };
    setSession(next);
    setNotSaved(!saveSession(next));
  }

  const fmt = (n: number | null) => (n === null ? "–" : `${Math.round(n)} ms`);

  return (
    <div>
      <div className="row">
        <button className="ghost" onClick={onBack}>
          Πίσω
        </button>
        <button className="ghost" onClick={exportOne}>
          Κατέβασε feedback
        </button>
      </div>
      <div className="card">
        <h2>Αξιολόγηση: {session.setName}</h2>
        <p className="muted">
          {stats.count} μετρημένες μεταβάσεις, {stats.withinTarget} εντός στόχου · σφάλμα εξόδου: διάμεσος {fmt(stats.outErrMsP50)}, μέγιστο{" "}
          {fmt(stats.outErrMsMax)} · κενό: διάμεσος {fmt(stats.gapMsP50)}, μέγιστο {fmt(stats.gapMsMax)}
        </p>
        {notSaved && <p className="error">Η αξιολόγηση δεν αποθηκεύτηκε τοπικά (γεμάτος χώρος).</p>}
        {error && <p className="error">{error}</p>}
        {rows.length === 0 && <p className="muted">Δεν καταγράφηκαν μεταβάσεις.</p>}
      </div>
      {rows.map(({ t, from, to, outErrMs, outOfTarget }, pos) => (
        <div className="card" key={pos}>
          <p>
            <b>{from?.name ?? "?"}</b> → <b>{to?.name ?? "?"}</b>
            {t.skipped && <span className="muted"> (παράλειψη)</span>}
            {t.interrupted && <span className="muted"> (διακοπή)</span>}
          </p>
          <p className="muted">
            {[from, to].map((x, k) => (
              <span key={k}>
                {k === 1 && " → "}
                {x ? `${x.bpm ?? "–"} BPM · ${x.camelot ?? "–"} · ενέργεια ${x.energy === null ? "–" : x.energy.toFixed(2)}` : "–"}
              </span>
            ))}
          </p>
          <p className="muted">
            Έξοδος {mmss(t.plannedEndSec)} (πραγματικά {t.actualOutSec === null ? "–" : mmss(t.actualOutSec)}) · Είσοδος {mmss(t.plannedStartSec)} (πραγματικά{" "}
            {t.actualInSec === null ? "–" : mmss(t.actualInSec)})
          </p>
          <p className={outOfTarget ? "error" : "muted"}>
            Σφάλμα εξόδου: {outErrMs === null ? "–" : `${outErrMs} ms`} · Κενό: {t.gapMs === null ? "–" : `${Math.round(t.gapMs)} ms`}
            {outOfTarget && " · εκτός στόχου"}
          </p>
          <div className="row">
            <button className={t.vote === "up" ? "" : "ghost"} onClick={() => patch(pos, { vote: t.vote === "up" ? null : "up" })}>
              👍
            </button>
            <button className={t.vote === "down" ? "" : "ghost"} onClick={() => patch(pos, { vote: t.vote === "down" ? null : "down" })}>
              👎
            </button>
            <button className="ghost" disabled={!set || !from || !to} onClick={() => replay(pos, t.fromId, t.toId)}>
              {replaying === pos ? "Σταμάτα" : "Ξανάκου τη μετάβαση"}
            </button>
          </div>
          <div className="row">
            {REASONS.map((r) => (
              <label key={r}>
                <input type="checkbox" checked={t.reasons.includes(r)} onChange={() => patch(pos, { reasons: toggleReason(t.reasons, r) })} /> {REASON_LABELS[r]}
              </label>
            ))}
          </div>
          <input
            type="text"
            placeholder="Σχόλιο"
            value={t.comment}
            onChange={(e) => patch(pos, { comment: e.target.value })}
            style={{ width: "100%" }}
          />
        </div>
      ))}
    </div>
  );
}
