'use client';

import { useState } from 'react';
import type { Me } from '@/lib/api';
import { useAction } from './action';
import { send } from './client';
import { ROLES } from './format';
import { Groupe, Rangee } from './ui';

/** Le compte de la personne connectée : qui elle est, et son mot de passe. */
export function Compte({ me }: { me: Me }) {
  const { busy, error, run } = useAction();
  const [fait, setFait] = useState(false);
  return (
    <Groupe titre="Mon accès" note="Il est personnel : pour partager cet espace, invitez la personne dans l’équipe.">
      <Rangee titre={me.name} aide={me.email}>
        <p>{me.role === 'super_admin' ? 'Super admin' : `${ROLES[me.access]}${me.organization ? `, ${me.organization}` : ', 8Tickets'}`}</p>
      </Rangee>
      <Rangee titre="Mot de passe" aide={fait ? 'C’est changé. Vos autres appareils ont été déconnectés.' : 'Le changer déconnecte vos autres appareils.'} erreur={error}>
        <form
          className="ouverture"
          onSubmit={async (x) => {
            x.preventDefault();
            const form = x.currentTarget;
            const { current, password } = Object.fromEntries(new FormData(form));
            setFait(false);
            if (await run(() => send('/auth/password', 'POST', { current, password }))) {
              form.reset();
              setFait(true);
            }
          }}
        >
          <input type="hidden" autoComplete="username" value={me.email} readOnly />
          <label>
            Mot de passe actuel
            <input name="current" type="password" autoComplete="current-password" required disabled={busy} />
          </label>
          <label>
            Nouveau mot de passe, 10 caractères au minimum
            <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} disabled={busy} />
          </label>
          <div className="gestes">
            <button className="btn or" disabled={busy}>
              Changer mon mot de passe
            </button>
          </div>
        </form>
      </Rangee>
    </Groupe>
  );
}
