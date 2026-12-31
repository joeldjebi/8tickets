'use client';

import { useState } from 'react';

export interface Assurance {
  state: 'insured' | 'sent' | 'accepted';
  insurer: string;
  amountXof: number;
  premiumXof: number;
  cases: { code: string; label: string; proof: string }[];
  canAsk: boolean;
  at: string | null;
  dueAt: string | null;
  /** Pourquoi la demande d'avant n'a pas abouti. */
  reason: string | null;
  refundedAt: string | null;
}
/** Les cas habituels, dits par le client. */
const PHRASES: Record<string, string> = { maladie: 'Je suis malade ou blessé', accident: 'J’ai eu un accident', deces: 'J’ai perdu un proche', vol: 'Mon vol est annulé' };
const F = (n: number) => `${n.toLocaleString('fr-FR')}\u00a0F`;

/** La demande de remboursement : le cas, le justificatif, puis ce que le client récupère. */
export function Demande({ a, place, erreur, occupe, onOui, onNon }: { a: Assurance; place: string; erreur: string; occupe: boolean; onOui: (f: FormData) => void; onNon: () => void }) {
  const [code, setCode] = useState('');
  const [fichier, setFichier] = useState<File>();
  const preuve = a.cases.find((c) => c.code === code)?.proof;
  const lourd = !!fichier && fichier.size > 8 * 1024 * 1024;
  return (
    <form
      className="saisie demande"
      onSubmit={(x) => {
        x.preventDefault();
        const f = new FormData(x.currentTarget);
        if (!lourd) onOui(f);
      }}
    >
      <p>{place}</p>
      <fieldset>
        <legend className="vh">Votre cas</legend>
        {a.cases.map((c) => (
          <label key={c.code}>
            <input type="radio" name="code" value={c.code} required checked={code === c.code} onChange={() => setCode(c.code)} />
            {PHRASES[c.code] ?? c.label}
          </label>
        ))}
      </fieldset>
      <div>
        <h3>Votre justificatif</h3>
        <label className="piece">
          <span>
            {fichier?.name ?? preuve ?? 'Une photo ou un PDF'}
            <small>{lourd ? 'Trop lourd : 8 Mo au maximum' : 'Seule l’assurance le voit'}</small>
          </span>
          <em>{fichier ? 'Changer' : 'Ajouter'}</em>
          <input type="file" name="proof" required accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(x) => setFichier(x.target.files?.[0])} />
        </label>
      </div>
      <label>
        Votre nom et prénom
        <input name="name" autoComplete="name" required minLength={2} maxLength={80} />
      </label>
      <label>
        <span>Un détail à ajouter (facultatif)</span>
        <textarea name="note" rows={2} maxLength={500} />
      </label>
      <p className="total">
        <span>Si c’est accepté</span>
        <b>{F(a.amountXof)}</b>
      </p>
      <p>Votre billet s’arrêtera. Les {F(a.premiumXof)} d’assurance ne sont pas rendus.</p>
      <p role="alert">{erreur}</p>
      <button className="gros rouge" disabled={occupe || lourd}>
        {occupe ? 'Envoi…' : 'Envoyer ma demande'}
      </button>
      <button type="button" className="gros contour" disabled={occupe} onClick={onNon}>
        Garder mon billet
      </button>
    </form>
  );
}
