'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import type { Papiers } from '@/lib/vendre';
import { francs, nombre, plural } from './format';
import { Chiffre, Groupe } from './ui';
import { useVendre } from './useVendre';

/** Billets papier avec QR code : impression, suivi des ventes au kiosque, annulation. */
export function BilletsPapier({ event: e, base }: { event: ManagedEvent; base: string }) {
  const url = `/organizer/events/${e.id}/papers`;
  const { data: d, busy, error, agir } = useVendre<Papiers>(url);
  const [ou, setOu] = useState('');
  const [category, setCategory] = useState('');
  const dispo = d?.room.filter((r) => r.free) ?? [];
  const choix = dispo.find((r) => r.category === category) ?? dispo[0];
  const somme = (k: 'total' | 'void' | 'sold' | 'entered') => d?.batches.reduce((n, b) => n + b[k], 0) ?? 0;
  const argent = d?.batches.reduce((n, b) => n + b.sold * b.priceXof, 0) ?? 0;

  async function imprimer(form: HTMLFormElement) {
    const f = new FormData(form);
    setOu('');
    if (await agir(url, 'POST', { label: f.get('label'), category: choix.category, count: Number(f.get('count')), priceXof: Number(f.get('prix')) })) form.reset();
  }
  async function noter(id: string, form: HTMLFormElement, state: string) {
    const f = new FormData(form);
    const [from, to] = [Number(f.get('du')), Number(f.get('au'))];
    if (state === 'void' && !confirm(`Annuler ${from === to ? `le billet n° ${from}` : `les billets n° ${from} à ${to}`} ? Ils ne permettront plus d’entrer. Ce geste ne se défait pas.`)) return;
    setOu(id);
    await agir(`${url}/${id}`, 'POST', { from, to, state });
  }

  return (
    <Groupe titre="2. Imprimez les billets" note="À vendre au kiosque ou de la main à la main. Chacun a son QR code, et les agents le scannent comme les autres.">
      {!d ? (
        <p className={error ? 'erreur' : 'aide'}>{error || 'Un instant…'}</p>
      ) : d.libre ? (
        <p className="aide">Les places de cet événement ne sont pas numérotées : les billets papier avec QR code ne sont pas disponibles.</p>
      ) : (
        <>
          {!!d.batches.length && (
            <div className="volet">
              <div className="chiffres trois">
                <Chiffre icone="valide" nom="Billets vendus" valeur={`${nombre(somme('sold'))} sur ${nombre(somme('total') - somme('void'))}`} part={somme('total') - somme('void') ? somme('sold') / (somme('total') - somme('void')) : 0} />
                <Chiffre icone="papier" nom="Ventes sur papier" valeur={francs(argent)} note="Encaissées par vous, sans commission" />
                <Chiffre icone="porte" nom="Déjà entrés" valeur={nombre(somme('entered'))} />
              </div>
              <ul className="lots">
                {d.batches.map((b) => (
                  <li key={b.id}>
                    <div className="mot">
                      <div>
                        <b>{b.label}</b>
                        <small>
                          {b.category}, {francs(b.priceXof)}. Billets n° 1 à {b.total}, {plural(b.sold, 'vendu', 'vendus')}
                          {!!b.void && `, ${plural(b.void, 'annulé', 'annulés')}`}
                          {!!b.entered && `, ${plural(b.entered, 'entré', 'entrés')}`}.
                        </small>
                      </div>
                      {b.void < b.total && (
                        <a className="btn cl" href={`/api${url}/${b.id}/pdf`}>
                          Télécharger
                        </a>
                      )}
                    </div>
                    <details className="detail">
                      <summary>Noter des ventes ou annuler</summary>
                      <form className="lignepapier" onSubmit={(ev) => { ev.preventDefault(); void noter(b.id, ev.currentTarget, ((ev.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? 'sold'); }}>
                        <label>
                          Du billet n°
                          <input name="du" type="number" inputMode="numeric" min={1} max={b.total} defaultValue={1} required />
                        </label>
                        <label>
                          au n°
                          <input name="au" type="number" inputMode="numeric" min={1} max={b.total} defaultValue={b.total} required />
                        </label>
                        <div className="gestes">
                          <button className="btn" value="sold" disabled={busy}>
                            Vendus
                          </button>
                          <button className="btn cl" value="unsold" disabled={busy}>
                            Pas vendus
                          </button>
                          <button className="btn cl" value="void" disabled={busy}>
                            Annuler ces billets
                          </button>
                        </div>
                      </form>
                    </details>
                    <p className="erreur" role="alert">
                      {ou === b.id && error}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="aide">Un billet scanné à l’entrée est compté comme vendu, même si vous ne l’avez pas noté.</p>
            </div>
          )}
          <form
            className="volet"
            onSubmit={(ev) => {
              ev.preventDefault();
              void imprimer(ev.currentTarget);
            }}
          >
            <h3>Imprimer des billets</h3>
            {choix ? (
              <>
                <p className="aide">{dispo.map((r) => `${r.category} : ${plural(r.free, 'place gardée', 'places gardées')}`).join(' · ')}</p>
                <div className="lot">
                  <label>
                    Qui les vendra ?
                    <input name="label" required minLength={2} maxLength={60} placeholder="Kiosque du Plateau" />
                  </label>
                  <label>
                    Catégorie
                    <select value={choix.category} onChange={(x) => setCategory(x.target.value)}>
                      {dispo.map((r) => (
                        <option key={r.category}>{r.category}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Nombre de billets
                    <input name="count" type="number" inputMode="numeric" min={1} max={Math.min(500, choix.free)} required />
                  </label>
                  <label>
                    Prix imprimé (F)
                    <input key={choix.category} name="prix" type="number" inputMode="numeric" min={0} defaultValue={choix.priceXof} required />
                  </label>
                </div>
                <p className="erreur" role="alert">
                  {!ou && error}
                </p>
                <div className="gestes">
                  <button className="btn" disabled={busy}>
                    Préparer les billets
                  </button>
                </div>
                <p className="aide">Vous recevez un PDF, quatre billets par page. Gardez ce fichier pour vous : une copie d’un billet entre si elle est présentée avant l’original.</p>
              </>
            ) : (
              <>
                <p className="aide">{d.batches.length ? 'Toutes les places gardées ont leur billet.' : 'Choisissez d’abord les places à garder pour le papier : elles ne se vendent plus en ligne.'}</p>
                <div className="gestes">
                  <Link className="btn cl" href={`${base}/${e.id}?onglet=papier#garder`}>
                    Choisir les places à garder
                  </Link>
                </div>
              </>
            )}
          </form>
        </>
      )}
    </Groupe>
  );
}
