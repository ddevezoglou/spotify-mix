import { useState } from "react";
import { saveSet, setPlaylistUrl } from "../data/sets";
import { TEMPO_LIMITS } from "../mix/music";
import type { SetPlan } from "../mix/plan";
import type { ExcludeReason } from "../mix/select";
import { addItems, createPlaylist } from "../spotify/api";
import { mmss } from "./format";

const REASONS: Record<ExcludeReason, string> = {
  "no-data": "λείπουν στοιχεία",
  bpm: "εκτός BPM",
  mood: "διάθεση",
  vocals: "φωνητικά",
  duplicate: "διπλό",
};

export interface PlanMeta {
  savedId: string | null;
  created: { id: string; url: string } | null;
  added: number; // items already in the playlist; a retry resumes after them
  done: boolean;
}
export const EMPTY_META: PlanMeta = { savedId: null, created: null, added: 0, done: false };

interface Props {
  plan: SetPlan;
  meta: PlanMeta; // lives in App, so it survives remounts of this screen
  onMeta(patch: Partial<PlanMeta>): void;
  onBack(): void;
  onPlay(setId: string): void;
}

export function Result({ plan, meta, onMeta, onBack, onPlay }: Props) {
  const { spec, items, coverage, shortfallMin, selection, genreNotes } = plan;
  const otherCount = items.filter((it) => genreNotes.other[it.profile.track.id]).length;
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { savedId, created, added, done } = meta;
  const [notSaved, setNotSaved] = useState(false);

  const coverageText = `Κάλυψη δεδομένων (BPM + ενέργεια/vibe): ${coverage.enoughPct}%`;

  const grouped = new Map<ExcludeReason, string[]>();
  for (const { profile, reason } of selection.excluded) {
    const list = grouped.get(reason) ?? [];
    list.push(`${profile.track.name} — ${profile.track.artists}`);
    grouped.set(reason, list);
  }

  async function create() {
    setCreating(true);
    setError(null);
    try {
      let pl = created;
      if (!pl) {
        const anyBpm = spec.bpm[0] === TEMPO_LIMITS[0] && spec.bpm[1] === TEMPO_LIMITS[1];
        const description = `Spotify Mix · ${anyBpm ? "" : `${spec.bpm[0]}–${spec.bpm[1]} BPM · `}${spec.durationMin}′`;
        pl = await createPlaylist(spec.name, description);
        onMeta({ created: pl }); // keep the link even if adding items fails; a retry reuses this playlist
      }
      const base = added;
      await addItems(pl.id, items.map((i) => i.profile.track.uri).slice(base), (n) => onMeta({ added: base + n }));
      if (savedId) setNotSaved(!setPlaylistUrl(savedId, pl.url));
      else {
        const id = saveSet(plan, pl.url);
        onMeta({ savedId: id });
        setNotSaved(id === null);
      }
      onMeta({ done: true });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setCreating(false);
    }
  }

  function play() {
    const id = savedId ?? saveSet(plan, created?.url);
    if (id === null) {
      setNotSaved(true);
      return;
    }
    onMeta({ savedId: id });
    onPlay(id);
  }

  return (
    <section>
      <button className="ghost" onClick={onBack}>
        ← Νέο set
      </button>
      <div className="card">
        <h2>{spec.name}</h2>
        {coverage.failed > 0 ? (
          <>
            <p>{coverageText}</p>
            <p className="error">{coverage.failed} αναζητήσεις απέτυχαν, δοκίμασε ξανά.</p>
          </>
        ) : (
          <p className={coverage.go ? "" : "error"}>
            {coverage.go
              ? `${coverageText} ✓`
              : `${coverageText}, κάτω από 80%. Πολλά tracks αποκλείστηκαν επειδή λείπουν στοιχεία.`}
          </p>
        )}
        <p className="muted">
          Από {coverage.total} tracks: {coverage.withBpm} με BPM, {coverage.withGenre} με tags από το Last.fm.
        </p>
        {items.length === 0 && (
          <p className="error">Κανένα track δεν πέρασε τα φίλτρα. Δες παρακάτω το «Αποκλείστηκαν» για την αιτία.</p>
        )}
        {otherCount > 0 && (
          <p className="muted">
            {otherCount} από τα tracks του set ίσως είναι άλλο είδος από το κύριο της playlist ({genreNotes.main}). Σημειώνονται
            παρακάτω· δεν αποκλείστηκαν.
          </p>
        )}
        {shortfallMin > 0 && (
          <p className="muted">
            Βρέθηκαν tracks για {spec.durationMin - shortfallMin} λεπτά από τα {spec.durationMin} που ζήτησες. Δεν γεμίσαμε με
            tracks που δεν ταιριάζουν.
          </p>
        )}
      </div>

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Track</th>
              <th>BPM</th>
              <th>Key</th>
              <th>Energy</th>
              <th>Ρόλος</th>
              <th>Τμήμα</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={it.profile.track.id}>
                <td>{i + 1}</td>
                <td>
                  {it.profile.track.name} <span className="muted">{it.profile.track.artists}</span>
                  {genreNotes.other[it.profile.track.id] && (
                    <span className="note"> · πιθανώς {genreNotes.other[it.profile.track.id]}</span>
                  )}
                </td>
                <td>{it.profile.features.bpm !== null ? Math.round(it.profile.features.bpm) : "—"}</td>
                <td>{it.profile.features.camelot ?? "—"}</td>
                <td>{it.profile.features.energy !== null ? it.profile.features.energy.toFixed(2) : "—"}</td>
                <td>{it.role}</td>
                <td>
                  {mmss(it.segment.startSec)}–{mmss(it.segment.endSec)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="card">
        <summary>Αποκλείστηκαν ({selection.excluded.length})</summary>
        {[...grouped.entries()].map(([reason, names]) => (
          <div key={reason}>
            <h3>
              {REASONS[reason]} ({names.length})
            </h3>
            <ul className="muted">
              {names.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        ))}
      </details>

      <div className="row">
        {!done && (
          <button disabled={creating || items.length === 0} onClick={create}>
            Δημιουργία playlist στο Spotify
          </button>
        )}
        <button className="ghost" disabled={items.length === 0} onClick={play}>
          Παίξε το set
        </button>
        {created && (
          <a href={created.url} target="_blank" rel="noreferrer">
            Άνοιγμα στο Spotify
          </a>
        )}
      </div>
      {notSaved && <p className="error">Το set δεν αποθηκεύτηκε τοπικά (γεμάτος χώρος).</p>}
      {error && (
        <p className="error">
          {error}{" "}
          <button className="ghost" onClick={create} disabled={creating}>
            Δοκίμασε ξανά
          </button>
        </p>
      )}
    </section>
  );
}
