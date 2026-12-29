'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { nombre, plural } from './format';
import { Rangee } from './ui';

const MAX = 100_000;

/**
 * Billets sans commission permis par événement : invitations et billets papier réunis.
 * Sans `id`, c'est le plafond général ; avec `id`, celui d'un événement (vide : il suit le plafond général).
 */
export function Plafond({ id, value, general, used = 0 }: { id?: string; value: number | null; general?: number; used?: number }) {
  const router = useRouter();
  const [saved, setSaved] = useState(value);
  const [text, setText] = useState(value === null ? '' : String(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const net = text.replace(/\s/g, '');
  const typed = /^\d+$/.test(net) && Number(net) <= MAX ? Number(net) : null;
  const valid = typed !== null || (!!id && net === '');
  const changed = typed !== saved;

  async function save(next: number | null) {
    setBusy(true);
    setError('');
    setDone(false);
    try {
      const res = await send<{ max: number | null }>(id ? `/admin/events/${id}/free-tickets` : '/admin/free-tickets', 'PUT', { max: next });
      setSaved(res.max);
      setText(res.max === null ? '' : String(res.max));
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
        <span className="vh">{id ? 'Billets sans commission pour cet événement, au plus' : 'Billets sans commission par événement, au plus'}</span>
        <input
          type="text"
          inputMode="numeric"
          value={text}
          placeholder={id && general !== undefined ? `Général : ${general}` : '0'}
          aria-invalid={!valid && text !== ''}
          onChange={(e) => {
            setText(e.target.value);
            setDone(false);
          }}
        />
      </label>
      <span>billets</span>
      <button className="btn or" disabled={busy || !valid || !changed}>
        Enregistrer
      </button>
      {id && saved !== null && (
        <button type="button" className="btn cl" disabled={busy} onClick={() => void save(null)}>
          Suivre le plafond général
        </button>
      )}
    </form>
  );
  const faux = text && !valid ? 'Entrez un nombre entier, de 0 à 100 000.' : '';
  if (id)
    return (
      <Rangee
        titre="Billets sans commission"
        aide={`${saved === null ? `Cet événement suit le plafond général (${nombre(general ?? 0)}).` : `Plafond propre à cet événement : ${nombre(saved)}.`} ${plural(used, 'billet utilisé', 'billets utilisés')}, invitations et papier réunis. Baisser le plafond n’annule aucun billet déjà fait.`}
        erreur={error || faux}
      >
        {field}
        {done && !faux && (
          <p className="aide" role="status">
            Enregistré.
          </p>
        )}
      </Rangee>
    );
  return (
    <section className="reglages">
      <header>
        <h2>Billets sans commission</h2>
        <p>Invitations gratuites et billets papier.</p>
      </header>
      <div>
        <div className="reglage">
          <div>
            <b>Plafond par événement</b>
            <p className="aide">Ces billets ne rapportent rien à 8Tickets. Au-delà de ce nombre, l’organisateur doit vous écrire. Vous pouvez choisir un autre plafond pour un événement, sur sa page, avec « Commission et plafond ».</p>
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
