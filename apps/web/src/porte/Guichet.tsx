'use client';

import { type FormEvent, useState } from 'react';
import type { Controle, PlaceGuichet, Verrou } from './controle';
import { heure } from './telephone';

/** Première ouverture d'un accès : le code personnel de l'agent. */
export function CodeAgent({ c, verrou, onOuvert }: { c: Controle; verrou: Verrou; onOuvert: () => void }) {
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  if (verrou.reason !== 'code')
    return (
      <main className="accueil">
        <h1>{verrou.reason === 'ailleurs' ? 'Déjà ouvert ailleurs' : 'Accès bloqué'}</h1>
        <p>{verrou.message}</p>
        <button className="gros" onClick={() => location.reload()}>
          Réessayer
        </button>
      </main>
    );
  return (
    <main className="accueil">
      <h1>Votre code d’agent</h1>
      <p>Les 4 chiffres donnés par l’organisateur. L’accès s’ouvrira ensuite sur ce téléphone, et sur aucun autre.</p>
      <form
        className="saisie"
        onSubmit={async (x) => {
          x.preventDefault();
          setOccupe(true);
          const m = await c.deverrouiller(String(new FormData(x.currentTarget).get('pin')));
          if (!m) return onOuvert();
          setErreur(m);
          setOccupe(false);
        }}
      >
        <input name="pin" className="code" inputMode="numeric" autoComplete="off" pattern="\d{4}" maxLength={4} required aria-label="Code à 4 chiffres" autoFocus />
        <p role="alert">{erreur}</p>
        <button className="gros" disabled={occupe}>
          Ouvrir l’accès
        </button>
      </form>
    </main>
  );
}

/** Entrer sans smartphone : le numéro de l'achat, puis le code reçu par e-mail. */
export function Guichet({ c, onClose }: { c: Controle; onClose: () => void }) {
  const [trouve, setTrouve] = useState<{ request: string; sentTo: string[]; tickets: PlaceGuichet[] } | null>(null);
  const [entres, setEntres] = useState<PlaceGuichet[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const faire = (quoi: (f: FormData) => Promise<void>) => async (x: FormEvent<HTMLFormElement>) => {
    x.preventDefault();
    const f = new FormData(x.currentTarget);
    setOccupe(true);
    setErreur('');
    await quoi(f).catch((e: Error) => setErreur(e.message));
    setOccupe(false);
  };
  const libres = trouve?.tickets.filter((t) => !t.usedAt) ?? [];
  return (
    <section className="journal guichet" aria-label="Guichet">
      <div>
        <h2>Guichet</h2>
        <button onClick={onClose}>Fermer</button>
      </div>
      {entres ? (
        <>
          <p className="fait" role="status">
            <b>{entres.length > 1 ? `${entres.length} personnes peuvent entrer` : entres.length ? 'La personne peut entrer' : 'Personne ne peut entrer'}</b>
            {entres.map((t) => t.place).join(' ; ') || 'Ces billets ont déjà servi.'}
          </p>
          <button
            className="gros"
            onClick={() => {
              setEntres(null);
              setTrouve(null);
            }}
          >
            Personne suivante
          </button>
        </>
      ) : trouve ? (
        <form
          className="saisie"
          key="code"
          onSubmit={faire(async (f) => {
            const refs = f.getAll('ref') as string[];
            const r = await c.entrerAuGuichet(trouve.request, String(f.get('code')), refs);
            setEntres(r.entered);
          })}
        >
          <p>
            Un code vient de partir à <b>{trouve.sentTo.join(' et ')}</b>. Demandez-le à la personne : c’est la preuve que ces billets sont à elle.
          </p>
          <fieldset>
            <legend>Qui entre maintenant ?</legend>
            {trouve.tickets.map((t) => (
              <label key={t.ref}>
                <input type="checkbox" name="ref" value={t.ref} defaultChecked={!t.usedAt} disabled={!!t.usedAt} />
                <span>
                  <b>{t.place}</b>
                  {t.usedAt ? `Déjà entré à ${heure(t.usedAt)}` : t.category}
                </span>
              </label>
            ))}
          </fieldset>
          <label>
            Code à 6 chiffres
            <input name="code" className="code" inputMode="numeric" autoComplete="off" maxLength={9} required />
          </label>
          <p role="alert">{erreur}</p>
          <button className="gros" disabled={occupe || !libres.length}>
            Faire entrer
          </button>
          <button type="button" className="lien" onClick={() => setTrouve(null)}>
            Chercher quelqu’un d’autre
          </button>
        </form>
      ) : (
        <form className="saisie" key="contact" onSubmit={faire(async (f) => setTrouve(await c.guichet(String(f.get('contact')))))}>
          <p>Pour une personne sans smartphone, ou dont le téléphone est éteint. Il faut du réseau.</p>
          <label>
            Numéro ou e-mail de l’achat
            <input name="contact" autoComplete="off" autoCapitalize="none" maxLength={200} required autoFocus />
          </label>
          <p role="alert">{erreur}</p>
          <button className="gros" disabled={occupe}>
            Chercher ses billets
          </button>
        </form>
      )}
    </section>
  );
}
