import { validateSpec, type CutStyle, type SetSpec, type Vocals } from "../mix/spec";

interface Props {
  value: SetSpec;
  onChange(s: SetSpec): void;
}

const VOCALS: [Vocals, string][] = [["none", "όχι"], ["some", "λίγα"], ["any", "αδιάφορο"]];
const CUTS: [CutStyle, string][] = [["full", "ολόκληρα"], ["club", "club"], ["fast", "γρήγορο"]];

export function SpecForm({ value, onChange }: Props) {
  const set = (patch: Partial<SetSpec>) => onChange({ ...value, ...patch });
  const num = (v: string, fallback: number) => (v === "" || Number.isNaN(Number(v)) ? fallback : Number(v));
  const errors = validateSpec(value);

  return (
    <div className="card">
      <h2>Προδιαγραφές set</h2>

      <p>
        <label>
          Όνομα <input value={value.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
      </p>

      <p className="muted">Το είδος είναι η playlist που διαλέγεις: το set κρατά μόνο τη διάθεση που ορίζεις εδώ.</p>

      <div className="row">
        <label>
          BPM (προαιρετικά, 60–200) από{" "}
          <input type="number" value={value.bpm[0]} onChange={(e) => set({ bpm: [num(e.target.value, value.bpm[0]), value.bpm[1]] })} />
        </label>
        <label>
          έως{" "}
          <input type="number" value={value.bpm[1]} onChange={(e) => set({ bpm: [value.bpm[0], num(e.target.value, value.bpm[1])] })} />
        </label>
      </div>

      <p>
        <label>
          Ενέργεια ({value.energy.toFixed(2)}){" "}
          <input type="range" min={0} max={1} step={0.05} value={value.energy} onChange={(e) => set({ energy: Number(e.target.value) })} />
        </label>
      </p>
      <p>
        <label>
          σκοτεινό ↔ φωτεινό ({value.valence.toFixed(2)}){" "}
          <input type="range" min={0} max={1} step={0.05} value={value.valence} onChange={(e) => set({ valence: Number(e.target.value) })} />
        </label>
      </p>
      <div className="row">
        <b>Φωνητικά</b>
        {VOCALS.map(([v, label]) => (
          <label key={v}>
            <input type="radio" name="vocals" checked={value.vocals === v} onChange={() => set({ vocals: v })} /> {label}
          </label>
        ))}
      </div>

      <p>
        <label>
          Διάρκεια (λεπτά){" "}
          <input type="number" value={value.durationMin} onChange={(e) => set({ durationMin: num(e.target.value, value.durationMin) })} />
        </label>
      </p>

      <div className="row">
        <b>Στυλ κοψίματος</b>
        {CUTS.map(([c, label]) => (
          <label key={c}>
            <input type="radio" name="cutStyle" checked={value.cutStyle === c} onChange={() => set({ cutStyle: c })} /> {label}
          </label>
        ))}
      </div>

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
