import type { ReactNode } from "react";
import { validateSpec, type CutStyle, type SetSpec, type Vocals } from "../mix/spec";

interface Props {
  value: SetSpec;
  onChange(s: SetSpec): void;
}

const VOCALS: [Vocals, string][] = [["none", "όχι"], ["some", "λίγα"], ["any", "αδιάφορο"]];
const CUTS: [CutStyle, string][] = [["full", "ολόκληρα"], ["club", "club"], ["fast", "γρήγορο"]];

/** One form field in its own box: title, control, and a short description of what it does. */
function Field({ title, help, children }: { title: string; help: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="field">
      <legend>{title}</legend>
      <div className="row">{children}</div>
      <p className="muted">{help}</p>
    </fieldset>
  );
}

export function SpecForm({ value, onChange }: Props) {
  const set = (patch: Partial<SetSpec>) => onChange({ ...value, ...patch });
  const num = (v: string, fallback: number) => (v === "" || Number.isNaN(Number(v)) ? fallback : Number(v));
  const errors = validateSpec(value);

  return (
    <div className="card">
      <h2>Προδιαγραφές set</h2>
      <p className="muted">Το είδος είναι η playlist που διαλέγεις. Εδώ ορίζεις τη διάθεση, τη διάρκεια και το πώς κόβονται τα κομμάτια.</p>

      <Field title="Όνομα" help="Το όνομα της νέας playlist που θα φτιαχτεί στο Spotify.">
        <input aria-label="Όνομα" value={value.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>

      <Field
        title="BPM (προαιρετικό)"
        help="Η ταχύτητα των κομματιών σε χτύπους το λεπτό. Άφησέ το 60–200 για να μη φιλτράρει καθόλου. Στένεψέ το (π.χ. 120–126) αν θες σταθερό ρυθμό."
      >
        <label>
          από{" "}
          <input type="number" value={value.bpm[0]} onChange={(e) => set({ bpm: [num(e.target.value, value.bpm[0]), value.bpm[1]] })} />
        </label>
        <label>
          έως{" "}
          <input type="number" value={value.bpm[1]} onChange={(e) => set({ bpm: [value.bpm[0], num(e.target.value, value.bpm[1])] })} />
        </label>
      </Field>

      <Field
        title={`Ενέργεια (${value.energy.toFixed(2)})`}
        help="Πόσο έντονα είναι τα κομμάτια: 0 ήρεμα, 1 πολύ δυνατά. Το set μένει γύρω από αυτή την τιμή και αποκλείει όσα είναι πολύ μακριά της."
      >
        <input aria-label="Ενέργεια" type="range" min={0} max={1} step={0.05} value={value.energy} onChange={(e) => set({ energy: Number(e.target.value) })} />
      </Field>

      <Field
        title={`Σκοτεινό ↔ φωτεινό (${value.valence.toFixed(2)})`}
        help="Η διάθεση των κομματιών: 0 σκοτεινό ή μελαγχολικό, 1 φωτεινό ή χαρούμενο."
      >
        <input aria-label="Σκοτεινό ↔ φωτεινό" type="range" min={0} max={1} step={0.05} value={value.valence} onChange={(e) => set({ valence: Number(e.target.value) })} />
      </Field>

      <Field
        title={`Κύματα (${value.wave.toFixed(2)})`}
        help="Μικρά ανεβοκατεβάσματα της ενέργειας μέσα στο set, ώστε να μην είναι επίπεδο. 0 = σταθερή ενέργεια, 0,3 = πιο έντονα κύματα. Όσο πιο μεγάλα, τόσο περισσότερα κομμάτια λίγο πάνω ή κάτω από την ενέργεια-στόχο χωράνε στο set."
      >
        <input aria-label="Κύματα" type="range" min={0} max={0.3} step={0.01} value={value.wave} onChange={(e) => set({ wave: Number(e.target.value) })} />
      </Field>

      <Field
        title="Φωνητικά"
        help="όχι: μόνο instrumental κομμάτια. λίγα: χωρίς κομμάτια με πολλά φωνητικά. αδιάφορο: όλα."
      >
        {VOCALS.map(([v, label]) => (
          <label key={v}>
            <input type="radio" name="vocals" checked={value.vocals === v} onChange={() => set({ vocals: v })} /> {label}
          </label>
        ))}
      </Field>

      <Field
        title="Διάρκεια (λεπτά)"
        help="Πόσο θα κρατήσει το set (30–720 λεπτά). Αν δεν βρεθούν αρκετά κομμάτια, θα δεις πόσα λεπτά βρέθηκαν. Δεν μπαίνουν κομμάτια που δεν ταιριάζουν."
      >
        <input aria-label="Διάρκεια" type="number" value={value.durationMin} onChange={(e) => set({ durationMin: num(e.target.value, value.durationMin) })} />
      </Field>

      <Field
        title="Στυλ κοψίματος"
        help="ολόκληρα: κάθε κομμάτι παίζει ολόκληρο. club: περίπου 3–4 λεπτά γύρω από το καλύτερο σημείο του. γρήγορο: περίπου 2 λεπτά, πιο συχνές αλλαγές."
      >
        {CUTS.map(([c, label]) => (
          <label key={c}>
            <input type="radio" name="cutStyle" checked={value.cutStyle === c} onChange={() => set({ cutStyle: c })} /> {label}
          </label>
        ))}
      </Field>

      {errors.length > 0 && (
        <ul className="error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
