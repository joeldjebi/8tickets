'use client';

import Link from 'next/link';
import { useState } from 'react';
import { reason, send } from './client';
import { Affiche } from './decor';

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = mode === 'register';
  /** Inscription en attente de son code : ce qui a été saisi, pour pouvoir renvoyer un code. */
  const [attente, setAttente] = useState<{ id: string; saisie: Record<string, FormDataEntryValue> } | null>(null);
  const [renvoye, setRenvoye] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    setRenvoye(false);
    try {
      if (attente) await send('/auth/verify', 'POST', { id: attente.id, ...body });
      else if (isNew) {
        const { id } = await send<{ id: string }>('/auth/register', 'POST', body);
        setAttente({ id, saisie: body });
        setBusy(false);
        return;
      } else await send('/auth/login', 'POST', body);
      const me = await send<{ role: string }>('/auth/me', 'GET');
      window.location.assign(me.role === 'organizer' ? '/organisateur' : '/admin');
    } catch (err) {
      setError(reason(err));
      setBusy(false);
    }
  }

  async function renvoyer() {
    if (!attente) return;
    setBusy(true);
    setError('');
    setRenvoye(false);
    try {
      const { id } = await send<{ id: string }>('/auth/register', 'POST', attente.saisie);
      setAttente({ ...attente, id });
      setRenvoye(true);
    } catch (err) {
      setError(reason(err));
    }
    setBusy(false);
  }

  return (
    <main className="porte">
      <Affiche />
      {attente ? (
        <form method="post" onSubmit={submit} key="code">
          <h1>Vérifiez vos e-mails</h1>
          <p>
            Nous avons envoyé un code à <b>{String(attente.saisie.email)}</b>. Il est valable 15 minutes. Pensez à regarder dans les courriers indésirables.
          </p>
          <label>
            Code à 6 chiffres
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*(\d\s*){6}" title="6 chiffres" maxLength={12} required autoFocus />
          </label>
          <p className="erreur" role="alert">
            {error}
          </p>
          <button className="btn or" disabled={busy}>
            Créer mon espace
          </button>
          <p role="status">{renvoye ? 'Un nouveau code est parti. L’ancien ne sert plus.' : ''}</p>
          <button type="button" className="btn" disabled={busy} onClick={renvoyer}>
            Renvoyer un code
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setAttente(null);
              setError('');
            }}
          >
            Changer d’adresse
          </button>
        </form>
      ) : (
        <form method="post" onSubmit={submit} key="saisie">
          <h1>{isNew ? 'Créez votre espace' : 'Connectez-vous'}</h1>
          {isNew && (
            <>
              <label>
                Votre nom
                <input name="name" autoComplete="name" required maxLength={80} />
              </label>
              <label>
                Nom de votre structure
                <input name="organization" autoComplete="organization" required maxLength={80} />
              </label>
            </>
          )}
          <label>
            Adresse e-mail
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            Mot de passe {isNew && <small>(10 caractères au minimum)</small>}
            <input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} required minLength={isNew ? 10 : undefined} />
          </label>
          {!isNew && (
            <p>
              <Link href="/mot-de-passe">Mot de passe oublié ?</Link>
            </p>
          )}
          <p className="erreur" role="alert">
            {error}
          </p>
          <button className="btn or" disabled={busy}>
            {isNew ? 'Recevoir mon code' : 'Se connecter'}
          </button>
          <p>
            {isNew ? 'Déjà un compte ? ' : 'Vous organisez un événement ? '}
            <Link href={isNew ? '/connexion' : '/inscription'}>{isNew ? 'Connectez-vous' : 'Créez votre espace'}</Link>
          </p>
        </form>
      )}
    </main>
  );
}
