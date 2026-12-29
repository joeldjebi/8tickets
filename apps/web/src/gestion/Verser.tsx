'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { PayoutOverview } from '@/lib/api';
import { useAction } from './action';
import { send } from './client';
import { francs, METHODS } from './format';

const MOYENS: [string, string][] = [...Object.entries(METHODS).filter(([k]) => k !== 'card'), ['virement', 'Virement bancaire'], ['cheque', 'Chèque'], ['especes', 'Espèces']];

/** Enregistre un versement déjà fait : le site ne déplace pas l'argent. */
export function Verser({ events }: { events: PayoutOverview['events'] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  // Les événements terminés d'abord : c'est eux que l'on paie.
  const dus = events.filter((e) => e.dueXof > 0).sort((a, b) => Number(b.past) - Number(a.past));
  const [id, setId] = useState(dus[0]?.id ?? '');
  const [fait, setFait] = useState('');
  if (!dus.length) return null;
  const choisi = dus.find((e) => e.id === id) ?? dus[0];
  // Un trop-perçu sur un autre événement de la même structure se déduit.
  const reste = Math.max(0, Math.min(choisi.dueXof, events.filter((e) => e.orgId === choisi.orgId).reduce((n, e) => n + e.dueXof, 0)));
  const plusieurs = new Set(dus.map((e) => e.orgId)).size > 1;
  return (
    <section className="carte bloc">
      <h2>Enregistrer un reversement</h2>
      <p className="aide">Envoyez d’abord l’argent, puis notez-le ici. L’organisateur reçoit un e-mail et voit son reçu.</p>
      <form
        key={`${choisi.id}${reste}`}
        className="versement"
        onSubmit={(x) => {
          x.preventDefault();
          const f = new FormData(x.currentTarget);
          const v = (k: string) => String(f.get(k) ?? '').trim();
          const amountXof = Number(v('montant').replace(/\s/g, ''));
          setFait('');
          void run(async () => {
            const p = await send<{ number: string }>('/admin/payouts', 'POST', { eventId: choisi.id, amountXof, method: v('moyen'), paidOn: v('date'), ...(v('reference') && { reference: v('reference') }), ...(v('note') && { note: v('note') }) });
            setFait(`Reçu ${p.number} enregistré : ${francs(amountXof)}.`);
            router.refresh();
          });
        }}
      >
        <label className="tout">
          Événement
          <select value={choisi.id} disabled={busy} onChange={(e) => setId(e.target.value)}>
            {dus.map((e) => (
              <option key={e.id} value={e.id}>
                {plusieurs && `${e.organization} : `}
                {e.title}, reste {francs(e.dueXof)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Montant, en francs
          <input name="montant" inputMode="numeric" pattern="[\d\s]+" required defaultValue={reste} disabled={busy} />
        </label>
        <label>
          Moyen
          <select name="moyen" defaultValue="virement" disabled={busy}>
            {MOYENS.map(([k, nom]) => (
              <option key={k} value={k}>
                {nom}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input name="date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} max={new Date().toISOString().slice(0, 10)} disabled={busy} />
        </label>
        <label>
          Référence
          <input name="reference" maxLength={80} placeholder="Numéro de transaction" disabled={busy} />
        </label>
        <label className="tout">
          Note, visible par l’organisateur
          <input name="note" maxLength={300} placeholder="Facultatif" disabled={busy} />
        </label>
        <div className="gestes tout">
          <button className="btn or" disabled={busy || !reste}>
            Enregistrer le reversement
          </button>
        </div>
      </form>
      <p className="aide" role="status">
        {fait || (!choisi.past && !choisi.cancelled ? 'Cet événement n’a pas encore eu lieu : c’est une avance.' : '')}
      </p>
      <p className="erreur" role="alert">
        {error}
      </p>
    </section>
  );
}

/** Corrige une erreur de saisie. Le reçu reste, barré. */
export function AnnulerVersement({ id, numero }: { id: string; numero: string }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const { busy, error, run } = useAction();
  if (!ouvert)
    return (
      <button type="button" className="plus" aria-label={`Annuler le reçu ${numero}`} onClick={() => setOuvert(true)}>
        Annuler
      </button>
    );
  return (
    <form
      className="motif-court"
      onSubmit={(x) => {
        x.preventDefault();
        const reason = String(new FormData(x.currentTarget).get('reason'));
        void run(async () => {
          await send(`/admin/payouts/${id}/cancel`, 'POST', { reason });
          router.refresh();
        });
      }}
    >
      <label>
        <span className="vh">Pourquoi annuler le reçu {numero}</span>
        <input name="reason" required minLength={5} maxLength={300} placeholder="Pourquoi ?" autoFocus disabled={busy} />
      </label>
      <div className="gestes">
        <button className="btn or" disabled={busy}>
          Annuler le reçu
        </button>
        <button type="button" className="btn cl" disabled={busy} onClick={() => setOuvert(false)}>
          Fermer
        </button>
      </div>
      <p className="erreur" role="alert">
        {error}
      </p>
    </form>
  );
}
