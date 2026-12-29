'use client';

/** Nombre entier, validé en quittant le champ ou avec Entrée. */
export const Nombre = ({ nom, valeur, min = 1, max, onChange }: { nom: string; valeur: number; min?: number; max: number; onChange: (n: number) => void }) => (
  <label>
    {nom}
    <input
      key={valeur}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      required
      defaultValue={valeur}
      onBlur={(e) => {
        const n = Math.min(max, Math.max(min, Math.round(Number(e.target.value)) || min));
        e.target.value = String(n);
        if (n !== valeur) onChange(n);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  </label>
);
