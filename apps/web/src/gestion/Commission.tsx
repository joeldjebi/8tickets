'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { Rangee } from './ui';

/** « 2,5 » ou « 2.5 » → 2.5 ; `null` si ce n'est pas un pourcentage valable. */
function lire(text: string) {
  const n = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(n) && n >= 0 && n <= 100 && Number(n.toFixed(2)) === n ? n : null;
}
const ecrire = (n: number) => String(n).replace('.', ',');

/**
 * Taux de commission de 8Tickets, en pourcentage du prix des billets.
 * Sans `id`, c'est le taux par défaut ; avec `id`, celui d'un événement ou d'un organisateur (`pour`), vide s'il suit le taux `general`.
 * Le plus précis l'emporte : l'événement, sinon l'organisateur, sinon le taux par défaut.
 */
export function Commission({ id, pour = 'evenement', value, general, parOrganisateur = false }: { id?: string; pour?: 'evenement' | 'organisateur'; value: number | null; general?: number; parOrganisateur?: boolean }) {
  const orga = pour === 'organisateur';
  const suivi = parOrganisateur ? 'le taux de l’organisateur' : 'le taux par défaut';
  const router = useRouter();
  const [saved, setSaved] = useState(value);
  const [text, setText] = useState(value === null ? '' : ecrire(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const path = id ? `/admin/${orga ? 'organizers' : 'events'}/${id}/commission` : '/admin/commission';
  const typed = text.trim() === '' && id ? null : lire(text);
  const valid = typed !== null || (!!id && text.trim() === '');
  const changed = typed !== saved;

  async function save(next: number | null) {
    setBusy(true);
    setError('');
    setDone(false);
    try {
      const res = await send<{ percent: number | null }>(path, 'PUT', { percent: next });
      setSaved(res.percent);
      setText(res.percent === null ? '' : ecrire(res.percent));
      setDone(true);
      router.refresh();
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }
  const field = (
    <form
      className="commission"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && changed) void save(typed);
      }}
    >
      <label>
        <span className="vh">{id ? `Commission de cet ${orga ? 'organisateur' : 'événement'}, en pourcentage` : 'Commission par défaut, en pourcentage'}</span>
        <input
          type="text"
          inputMode="decimal"
          value={text}
          placeholder={id && general !== undefined ? `${parOrganisateur ? 'Organisateur' : 'Par défaut'} : ${ecrire(general)}` : '0'}
          aria-invalid={!valid && text !== ''}
          onChange={(e) => {
            setText(e.target.value);
            setDone(false);
          }}
        />
      </label>
      <span>%</span>
      <button className="btn or" disabled={busy || !valid || !changed}>
        Enregistrer
      </button>
      {id && saved !== null && (
        <button type="button" className="btn cl" disabled={busy} onClick={() => void save(null)}>
          Suivre {suivi}
        </button>
      )}
    </form>
  );
  const texte = (
    <>
      {id
        ? saved === null
          ? `Cet ${orga ? 'organisateur' : 'événement'} suit ${suivi} (${ecrire(general ?? 0)} %).`
          : `Taux propre à cet ${orga ? 'organisateur' : 'événement'} : ${ecrire(saved)} %.`
        : 'Part de 8Tickets sur le prix des billets, retenue sur ce qui revient à l’organisateur. Le client paie le même prix. Pour un taux différent, ouvrez la page d’un organisateur ou d’un événement.'}{' '}
      {orga && 'Il vaut pour tous ses événements, sauf ceux qui ont leur propre taux. '}
      Un changement ne s’applique qu’aux prochaines commandes : les ventes passées gardent leur taux.
    </>
  );
  const faux = text && !valid ? 'Entrez un pourcentage de 0 à 100, avec deux décimales au plus.' : '';
  return id ? (
    <Rangee titre="Commission de 8Tickets" aide={texte} erreur={error || faux}>
      {field}
      {done && !faux && (
        <p className="aide" role="status">
          Enregistré.
        </p>
      )}
    </Rangee>
  ) : (
    <section className="reglages" id="commission">
      <header>
        <h2>Commission</h2>
        <p>La part de 8Tickets sur chaque vente.</p>
      </header>
      <div>
        <div className="reglage">
          <div>
            <b>Taux par défaut</b>
            <p className="aide">{texte}</p>
            <p className={faux ? 'erreur' : 'aide'} role="alert">
              {error || faux || (done ? 'Enregistré.' : '')}
            </p>
          </div>
          {field}
        </div>
      </div>
    </section>
  );
}
