'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAction } from './action';
import { espaceDe, send } from './client';
import { Affiche } from './decor';

const chezSoi = async () => {
  const me = await send<{ role: string }>('/auth/me', 'GET');
  window.location.assign(espaceDe(me.role));
};

/** Mot de passe oublié : l'adresse, puis le code reçu et le nouveau mot de passe. */
export function MotDePasse() {
  const [demande, setDemande] = useState<{ id: string; email: string } | null>(null);
  const [renvoye, setRenvoye] = useState(false);
  const { busy, error, run } = useAction();
  const demander = (email: string) => run(async () => setDemande({ email, ...(await send<{ id: string }>('/auth/forgot', 'POST', { email })) }));
  return (
    <main className="porte">
      <Affiche />
      {!demande ? (
        <form
          key="adresse"
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void demander(String(new FormData(e.currentTarget).get('email')).trim());
          }}
        >
          <h1>Mot de passe oublié</h1>
          <p>Entrez l’adresse de votre compte. Nous vous envoyons un code pour en choisir un nouveau.</p>
          <label>
            Adresse e-mail
            <input name="email" type="email" autoComplete="email" required autoFocus />
          </label>
          <p className="erreur" role="alert">
            {error}
          </p>
          <button className="btn or" disabled={busy}>
            Recevoir mon code
          </button>
          <p>
            <Link href="/connexion">Retour à la connexion</Link>
          </p>
        </form>
      ) : (
        <form
          key="code"
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            const { code, password } = Object.fromEntries(new FormData(e.currentTarget));
            void run(async () => {
              await send('/auth/reset', 'POST', { id: demande.id, code, password });
              await chezSoi();
            });
          }}
        >
          <h1>Vérifiez vos e-mails</h1>
          <p>
            Si <b>{demande.email}</b> a un compte, un code vient d’y être envoyé. Il est valable 15 minutes. Pensez à regarder dans les courriers indésirables.
          </p>
          <label>
            Code à 6 chiffres
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*(\d\s*){6}" title="6 chiffres" maxLength={12} required autoFocus />
          </label>
          <label>
            Nouveau mot de passe <small>(10 caractères au minimum)</small>
            <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
          </label>
          <p className="erreur" role="alert">
            {error}
          </p>
          <button className="btn or" disabled={busy}>
            Changer mon mot de passe
          </button>
          <p role="status">{renvoye ? 'Un nouveau code est parti.' : ''}</p>
          <button type="button" className="btn" disabled={busy} onClick={async () => setRenvoye(await demander(demande.email))}>
            Renvoyer un code
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setDemande(null)}>
            Changer d’adresse
          </button>
        </form>
      )}
    </main>
  );
}

const PEUT = {
  owner: 'Vous pourrez tout gérer.',
  assistant: 'Vous pourrez préparer et suivre les événements.',
  accountant: 'Vous pourrez suivre les ventes et les reversements.',
};
export interface Invitation {
  email: string;
  team: string;
  access: keyof typeof PEUT;
  /** L'espace d'une compagnie d'assurance. */
  insurer?: boolean;
}
/** Première connexion d'une personne invitée dans une équipe. */
export function Rejoindre({ token, invitation: i }: { token: string; invitation: Invitation | null }) {
  const { busy, error, run } = useAction();
  return (
    <main className="porte">
      <Affiche />
      {i ? (
        <form
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            const { name, password } = Object.fromEntries(new FormData(e.currentTarget));
            void run(async () => {
              await send(`/invitations/${encodeURIComponent(token)}`, 'POST', { name, password });
              await chezSoi();
            });
          }}
        >
          <h1>Rejoignez {i.team}</h1>
          <p>
            Votre adresse de connexion : <b>{i.email}</b>. {i.insurer ? (i.access === 'owner' ? 'Vous pourrez faire votre offre et répondre aux demandes.' : 'Vous pourrez répondre aux demandes des clients.') : PEUT[i.access]}
          </p>
          <input type="hidden" name="email" autoComplete="username" value={i.email} readOnly />
          <label>
            Votre nom
            <input name="name" autoComplete="name" required minLength={2} maxLength={80} autoFocus />
          </label>
          <label>
            Choisissez votre mot de passe <small>(10 caractères au minimum)</small>
            <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
          </label>
          <p className="erreur" role="alert">
            {error}
          </p>
          <button className="btn or" disabled={busy}>
            Créer mon accès
          </button>
        </form>
      ) : (
        <form>
          <h1>Invitation expirée</h1>
          <p>Ce lien a déjà servi ou n’est plus valable. Mot de passe déjà choisi ? Connectez-vous. Sinon, demandez une nouvelle invitation à la personne qui vous l’a envoyée.</p>
          <Link className="btn" href="/connexion">
            Se connecter
          </Link>
        </form>
      )}
    </main>
  );
}
