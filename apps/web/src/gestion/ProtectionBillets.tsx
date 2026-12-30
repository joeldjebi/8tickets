'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ManagedEvent, Protection } from '@/lib/api';
import { reason, send } from './client';
import { hour, shortDay } from './format';
import { Rangee } from './ui';

const CHOIX = [0, 1, 2, 3, 6, 12, 24, 48, 72, 168, 336, 720];
const duree = (h: number) => (h === 0 ? 'À l’ouverture des portes' : h < 48 ? `${h} h avant les portes` : `${h / 24} jours avant les portes`);
const Delais = ({ value }: { value: number | null }) =>
  // Un délai réglé autrement que par cette liste reste affiché.
  [...new Set([...CHOIX, ...(value === null ? [] : [value])])]
    .sort((a, b) => a - b)
    .map((h) => (
      <option key={h} value={h}>
        {duree(h)}
      </option>
    ));

/** Billets d'un événement : renforcés ou non, et quand le QR code apparaît. */
export function ProtectionBillets({ event: e, general }: { event: ManagedEvent; general: Protection }) {
  const router = useRouter();
  const [v, setV] = useState({ secured: e.secured, revealHours: e.revealHours });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const renforce = v.secured ?? general.secured,
    heures = v.revealHours ?? general.revealHours;
  async function change(next: typeof v) {
    const devient = next.secured ?? general.secured;
    if (e.sold && devient !== renforce) {
      const texte = devient
        ? 'Des billets sont déjà vendus. Leurs PDF imprimés et leurs cartes Wallet ne permettront plus d’entrer : chaque client devra ouvrir son billet sur son téléphone. Un e-mail les prévient environ 5 minutes après. Continuer ?'
        : 'Les billets auront à nouveau un QR code fixe, qui peut être copié. Un e-mail prévient les clients environ 5 minutes après. Continuer ?';
      if (!confirm(texte)) return;
    }
    const avant = v;
    setBusy(true);
    setError('');
    setV(next);
    try {
      await send(`/admin/events/${e.id}/protection`, 'POST', next);
      router.refresh();
    } catch (err) {
      setV(avant);
      setError(reason(err));
    }
    setBusy(false);
  }
  const quand = new Date(Date.parse(e.doorsAt) - heures * 3_600_000).toISOString();
  return (
    <Rangee
      titre="Sécurité des billets"
      aide={
        renforce
          ? `Un billet sur un seul téléphone, avec un QR code qui change toutes les 15 secondes. Les clients le verront à partir du ${shortDay(quand)} à ${hour(quand)}. Le PDF est un simple reçu.`
          : 'QR code fixe : le billet s’imprime et s’ajoute à Wallet, mais il peut être copié. Le premier arrivé entre.'
      }
      erreur={error}
    >
      <label>
        <span className="vh">Type de billets</span>
        <select value={String(v.secured)} disabled={busy} onChange={(x) => void change({ ...v, secured: x.target.value === 'null' ? null : x.target.value === 'true' })}>
          <option value="null">Réglage général ({general.secured ? 'renforcés' : 'standard'})</option>
          <option value="true">Renforcés pour cet événement</option>
          <option value="false">Standard pour cet événement</option>
        </select>
      </label>
      {renforce && (
        <label>
          Le QR code apparaît
          <select value={String(v.revealHours)} disabled={busy} onChange={(x) => void change({ ...v, revealHours: x.target.value === 'null' ? null : Number(x.target.value) })}>
            <option value="null">Réglage général ({duree(general.revealHours).toLowerCase()})</option>
            <Delais value={v.revealHours} />
          </select>
        </label>
      )}
    </Rangee>
  );
}

/** Réglage général, pour tous les événements sans choix particulier. */
export function ReglageProtection({ initial }: { initial: Protection }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(next: Protection) {
    const avant = v;
    setBusy(true);
    setError('');
    setV(next);
    try {
      setV(await send<Protection>('/admin/protection', 'PUT', next));
      router.refresh();
    } catch (err) {
      setV(avant);
      setError(reason(err));
    }
    setBusy(false);
  }
  return (
    <section className="reglages">
      <header>
        <h2>Billets renforcés</h2>
        <p>Contre les copies et les partages. La page de chaque événement permet de faire une exception.</p>
      </header>
      <div>
        <div className="reglage">
          <div>
            <b>Type de billets</b>
            <span>{v.secured ? 'Un billet sur un seul téléphone, un QR code qui change toutes les 15 secondes. L’e-mail est toujours demandé à l’achat, et le PDF est un simple reçu.' : 'QR code fixe : il s’imprime et s’ajoute à Wallet, mais il peut être copié.'}</span>
          </div>
          <label className="bascule">
            <input type="checkbox" role="switch" aria-label="Billets renforcés" checked={v.secured} disabled={busy} onChange={(e) => void change({ ...v, secured: e.target.checked })} />
            <span>{v.secured ? 'Renforcés' : 'Standard'}</span>
          </label>
        </div>
        <div className="reglage">
          <div>
            <b>Apparition du QR code</b>
            <span>Avant ce moment, le client voit son billet et sa place, mais pas le QR code. {v.secured ? '' : 'Ne sert que pour les événements renforcés.'}</span>
          </div>
          <label>
            <span className="vh">Moment où le QR code apparaît</span>
            <select value={v.revealHours} disabled={busy} onChange={(e) => void change({ ...v, revealHours: Number(e.target.value) })}>
              <Delais value={v.revealHours} />
            </select>
          </label>
        </div>
        <p className="erreur" role="alert">
          {error}
        </p>
      </div>
    </section>
  );
}
