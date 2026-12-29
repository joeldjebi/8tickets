'use client';

import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import type { Invite } from '@/lib/vendre';
import { plural } from './format';
import { Groupe } from './ui';
import { useVendre } from './useVendre';

interface Ligne {
  name: string;
  email: string;
  seats: string;
}
const VIDE: Ligne = { name: '', email: '', seats: '1' };

/** « Nom ; e-mail ; places » : une ligne par invité, comme copiée d'un tableur. */
const decouper = (texte: string): Ligne[] =>
  texte
    .split('\n')
    .map((l) => l.split(/[\t;,]/).map((x) => x.trim()))
    .filter((c) => c.some(Boolean))
    .map((c) => {
      const email = c.find((x) => x.includes('@')) ?? '';
      const seats = c.find((x) => /^\d$/.test(x)) ?? '1';
      return { name: c.find((x) => x && x !== email && !/^\d+$/.test(x)) ?? '', email, seats };
    });

/** Debout ou sans numéro, plusieurs places portent le même nom : on les compte. */
const lister = (places: string[]) =>
  [...new Set(places)]
    .map((p) => {
      const n = places.filter((x) => x === p).length;
      return n > 1 ? `${n} × ${p}` : p;
    })
    .join(' ; ');

/** Invitations gratuites : partenaires, presse, artistes. */
export function Invites({ event: e }: { event: ManagedEvent }) {
  const url = `/organizer/events/${e.id}/guests`;
  const { data, busy, error, setError, agir } = useVendre<Invite[]>(url);
  const [lignes, setLignes] = useState<Ligne[]>([VIDE]);
  const [category, setCategory] = useState(e.ticketTypes[0]?.name ?? '');
  const [block, setBlock] = useState('');
  const [fait, setFait] = useState('');
  const blocs = e.plan.placement === 'libre' ? [] : e.plan.rings.flatMap((r) => r.blocks).map((b) => b.id);
  const change = (i: number, k: keyof Ligne, v: string) => setLignes(lignes.map((l, j) => (i === j ? { ...l, [k]: v } : l)));
  const total = lignes.reduce((n, l) => n + (Number(l.seats) || 0), 0);

  async function envoyer() {
    setFait('');
    const guests = lignes.map((l) => ({ ...l, seats: Number(l.seats) }));
    if (await agir(url, 'POST', { guests, category, block: block || undefined })) {
      setLignes([VIDE]);
      setFait(`${plural(guests.length, 'invitation envoyée', 'invitations envoyées')}.`);
    }
  }

  return (
    <Groupe titre="Invitations gratuites" note="Pour vos partenaires, la presse ou les artistes. De vraies places, sans frais ni commission.">
      <form
        className="volet"
        onSubmit={(ev) => {
          ev.preventDefault();
          void envoyer();
        }}
      >
        <h3>Inviter</h3>
        <p className="aide">Chaque invité reçoit ses billets par e-mail. Les places sont prises côte à côte quand c’est possible.</p>
        <ul className="invites">
          {lignes.map((l, i) => (
            <li key={i}>
              <label>
                Nom
                <input value={l.name} onChange={(x) => change(i, 'name', x.target.value)} required minLength={2} maxLength={80} autoComplete="off" />
              </label>
              <label>
                E-mail
                <input type="email" value={l.email} onChange={(x) => change(i, 'email', x.target.value)} required maxLength={200} autoComplete="off" />
              </label>
              <label>
                Places
                <input type="number" inputMode="numeric" min={1} max={8} value={l.seats} onChange={(x) => change(i, 'seats', x.target.value)} required />
              </label>
              <button type="button" className="oter" disabled={lignes.length === 1} aria-label={`Retirer l’invité ${i + 1}`} onClick={() => setLignes(lignes.filter((_, j) => j !== i))}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="gestes">
          <button type="button" className="plus" disabled={lignes.length >= 100} onClick={() => setLignes([...lignes, VIDE])}>
            Ajouter un invité
          </button>
        </div>
        <details className="detail">
          <summary>Coller une liste</summary>
          <label>
            Une ligne par invité : nom, e-mail, nombre de places
            <textarea
              rows={4}
              placeholder={'Awa Koné, awa@exemple.ci, 2'}
              onChange={(x) => {
                const lues = decouper(x.target.value);
                if (lues.length) setLignes(lues.slice(0, 100));
                setError(lues.length > 100 ? 'Cent invités au plus à la fois : les premiers sont gardés.' : '');
              }}
            />
          </label>
        </details>
        <div className="lot">
          <label>
            Catégorie
            <select value={category} onChange={(x) => setCategory(x.target.value)}>
              {e.ticketTypes.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          {blocs.length > 1 && (
            <label>
              Bloc
              <select value={block} onChange={(x) => setBlock(x.target.value)}>
                <option value="">Le premier libre</option>
                {blocs.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="erreur" role="alert">
          {error}
        </p>
        <p className="aide" role="status">
          {fait}
        </p>
        <div className="gestes">
          <button className="btn" disabled={busy}>
            {busy ? 'Un instant…' : `Envoyer ${plural(total, 'place', 'places')}`}
          </button>
        </div>
      </form>
      {!!data?.length && (
        <div className="volet">
          <h3>Déjà invités</h3>
          {data.some((g) => g.name.includes('•')) && <p className="aide">Pour protéger vos invités, leur nom et leur e-mail sont en partie cachés après l’envoi.</p>}
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Invité</th>
                  <th className="opt">Places</th>
                  <th className="opt">État</th>
                  <th>
                    <span className="vh">Geste</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map((g) => {
                  const etat = g.cancelled ? 'Annulée' : g.entered ? `${g.entered} sur ${g.places.length} entrés` : g.mailed ? 'Envoyée' : 'Envoi en cours';
                  return (
                    <tr key={g.id}>
                      <td>
                        <b>{g.name}</b>
                        <br />
                        <small className="doux mail">{g.email}</small>
                        <small className="mob">
                          {g.category}, {lister(g.places)}. {etat}
                        </small>
                      </td>
                      <td className="opt">
                        <small>
                          {g.category}
                          <br />
                          {lister(g.places)}
                        </small>
                      </td>
                      <td className="opt">{etat}</td>
                      <td className="n">
                        {!g.cancelled && !g.entered && (
                          <button type="button" className="plus" disabled={busy} onClick={() => confirm(`Annuler l’invitation de ${g.name} ? Ses billets ne permettront plus d’entrer, et ses places repartent en vente. Pensez à le prévenir.`) && void agir(`${url}/${g.id}`, 'DELETE')}>
                            Annuler<span className="vh"> l’invitation de {g.name}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Groupe>
  );
}
