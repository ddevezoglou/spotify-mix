import { useState } from "react";
import { listSets, loadSet } from "../data/sets";
import { buildExport, exportFilename } from "../player/feedback";
import { uniqueSetIds, voteCounts } from "../player/review";
import { listSessions, loadCorrections, saveSession, unexportedCount } from "../player/store";
import { downloadJson } from "./download";

interface Props {
  onPlay(setId: string): void;
  onReview(sessionId: string): void;
}

const fmtDate = (ms: number) => new Date(ms).toLocaleString("el-GR", { dateStyle: "short", timeStyle: "short" });

export function Sets({ onPlay, onReview }: Props) {
  const [sets] = useState(() => listSets());
  const [sessions, setSessions] = useState(() => listSessions());
  const [pending, setPending] = useState(() => unexportedCount());
  const [error, setError] = useState<string | null>(null);

  function exportAll() {
    const all = listSessions();
    const setList = uniqueSetIds(all).flatMap((id) => loadSet(id) ?? []);
    const now = Date.now();
    downloadJson(exportFilename(new Date(now)), buildExport(all, setList, loadCorrections(), now));
    const failed = all.map((s) => ({ ...s, exportedAt: now })).filter((s) => !saveSession(s)).length;
    setError(failed ? "Δεν αποθηκεύτηκε η σήμανση εξαγωγής (γεμάτος χώρος)." : null);
    setSessions(listSessions());
    setPending(unexportedCount());
  }

  return (
    <div>
      <div className="card">
        <h2>Sets</h2>
        {sets.length === 0 && <p className="muted">Δεν υπάρχουν αποθηκευμένα sets.</p>}
        <ul>
          {[...sets].reverse().map((s) => (
            <li key={s.id}>
              {s.name} <span className="muted">{fmtDate(s.createdAt)}</span>{" "}
              <button className="ghost" onClick={() => onPlay(s.id)}>
                Παίξε
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="card">
        <h2>Sessions</h2>
        {pending > 0 && <p className="muted">{pending} sessions δεν έχουν εξαχθεί</p>}
        {error && <p className="error">{error}</p>}
        {sessions.length === 0 && <p className="muted">Δεν υπάρχουν sessions.</p>}
        <ul>
          {sessions.map((s) => {
            const v = voteCounts(s);
            return (
              <li key={s.id}>
                {fmtDate(s.startedAt)} · {s.setName} · {s.transitions.length} μεταβάσεις · 👍 {v.up} 👎 {v.down} ·{" "}
                {s.exportedAt !== null ? "εξήχθη" : "δεν εξήχθη"}{" "}
                <button className="ghost" onClick={() => onReview(s.id)}>
                  Αξιολόγηση
                </button>
              </li>
            );
          })}
        </ul>
        <button className="ghost" disabled={sessions.length === 0} onClick={exportAll}>
          Κατέβασε feedback
        </button>
      </div>
    </div>
  );
}
