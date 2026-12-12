import { useEffect, useState } from "react";
import { clearClientId, getAccessToken, getClientId, handleRedirect, login, logout } from "./spotify/auth";
import { getMe } from "./spotify/api";
import { INITIAL_FORM, NewSet, type NewSetForm } from "./components/NewSet";
import { EMPTY_META, Result, type PlanMeta } from "./components/Result";
import type { SetPlan } from "./mix/plan";
import { Setup } from "./components/Setup";
import { Player } from "./components/Player";
import { Review } from "./components/Review";
import { Sets } from "./components/Sets";
import { endSession } from "./player/feedback";
import { findResumable, loadSession, saveSession, type Session } from "./player/store";

type View =
  | { kind: "new" }
  | { kind: "result" }
  | { kind: "sets" }
  | { kind: "player"; setId: string; sessionId?: string }
  | { kind: "review"; sessionId: string };

export function App() {
  const [me, setMe] = useState<{ id: string; display_name: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<SetPlan | null>(null);
  const [meta, setMeta] = useState<PlanMeta>(EMPTY_META);
  const [view, setView] = useState<View>({ kind: "new" });
  const [resumable, setResumable] = useState<Session | null>(null);
  const [form, setForm] = useState<NewSetForm>(INITIAL_FORM);

  useEffect(() => {
    if (me && view.kind !== "player") setResumable(findResumable());
  }, [me, view.kind]);

  useEffect(() => {
    (async () => {
      try {
        await handleRedirect();
        if (await getAccessToken()) {
          setMe(await getMe());
          setResumable(findResumable());
        }
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (!getClientId()) return <Setup />;

  return (
    <main className="wrap">
      <header className="top">
        <h1>Spotify Mix</h1>
        <div className="who">
          <button
            className="ghost"
            onClick={() => {
              clearClientId();
              location.reload();
            }}
          >
            Αλλαγή Client ID
          </button>
          {me && (
            <>
              {me.display_name}
              <button
                className="ghost"
                onClick={() => {
                  logout();
                  setMe(null);
                }}
              >
                Αποσύνδεση
              </button>
            </>
          )}
        </div>
      </header>

      {error && <p className="error">{error}</p>}
      {loading && <p className="muted">Φόρτωση…</p>}

      {!loading && !me && (
        <div className="card center">
          <p>Σύνδεση με τον λογαριασμό σου στο Spotify (χρειάζεται Premium).</p>
          <button onClick={() => login().catch((e) => setError(String(e.message ?? e)))}>Σύνδεση με Spotify</button>
        </div>
      )}

      {me && (
        <>
          {resumable && view.kind !== "player" && view.kind !== "review" && (
            <div className="card row">
              <span>
                Συνέχισε το set “{resumable.setName}” από το track {resumable.currentIndex + 1}
              </span>
              <button
                onClick={() => {
                  setView({ kind: "player", setId: resumable.setId, sessionId: resumable.id });
                  setResumable(null);
                }}
              >
                Συνέχισε
              </button>
              <button
                className="ghost"
                onClick={() => {
                  // Read-modify-write: `resumable` may be an older copy than what is stored.
                  const cur = loadSession(resumable.id);
                  if (cur?.status === "active" && !saveSession(endSession(cur, Date.now()))) {
                    setError("Δεν αποθηκεύτηκε το κλείσιμο του set (γεμάτος χώρος).");
                  }
                  setResumable(null);
                }}
              >
                Κλείσε το
              </button>
            </div>
          )}
          {(view.kind === "new" || view.kind === "result" || view.kind === "sets") && (
            <nav className="tabs">
              <button className={view.kind !== "sets" ? "on" : ""} onClick={() => setView({ kind: plan ? "result" : "new" })}>
                Νέο set
              </button>
              <button className={view.kind === "sets" ? "on" : ""} onClick={() => setView({ kind: "sets" })}>
                Sets
              </button>
            </nav>
          )}
          {view.kind === "new" && (
            <NewSet
              myId={me.id}
              form={form}
              onForm={(patch) => setForm((f) => ({ ...f, ...patch }))}
              onPlan={(p) => {
                setPlan(p);
                setMeta(EMPTY_META);
                setView({ kind: "result" });
              }}
            />
          )}
          {view.kind === "result" && plan && (
            <Result
              plan={plan}
              meta={meta}
              onMeta={(patch) => setMeta((m) => ({ ...m, ...patch }))}
              onBack={() => {
                setPlan(null);
                setMeta(EMPTY_META);
                setView({ kind: "new" });
              }}
              onPlay={(setId) => setView({ kind: "player", setId })}
            />
          )}
          {view.kind === "sets" && (
            <Sets
              onPlay={(setId) => setView({ kind: "player", setId })}
              onReview={(sessionId) => setView({ kind: "review", sessionId })}
            />
          )}
          {view.kind === "player" && (
            <Player
              key={`${view.setId}:${view.sessionId ?? ""}`}
              setId={view.setId}
              sessionId={view.sessionId}
              onExit={() => setView({ kind: plan ? "result" : "sets" })}
              onEnd={(sessionId) => setView({ kind: "review", sessionId })}
            />
          )}
          {view.kind === "review" && <Review sessionId={view.sessionId} onBack={() => setView({ kind: "sets" })} />}
        </>
      )}
    </main>
  );
}
