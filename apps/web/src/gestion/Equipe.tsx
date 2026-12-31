'use client';

import { useState } from 'react';
import type { Access, Team } from '@/lib/api';
import { useAction } from './action';
import { send } from './client';
import { petiteDate, ROLES } from './format';

const DROITS: Record<'orga' | 'admin' | 'assurance', Record<Access, string>> = {
  orga: {
    owner: 'Tout, y compris l’argent, l’équipe et l’historique.',
    assistant: 'Prépare les événements, les places, les portes et les agents. Ne voit pas les ventes en argent.',
    accountant: 'Voit les ventes, les acheteurs, les reversements et télécharge les fichiers. Ne change rien.',
  },
  admin: {
    owner: 'Tout.',
    assistant: 'Valide ou refuse les événements. Ne voit pas l’argent.',
    accountant: 'Voit les ventes, enregistre les reversements et les remboursements.',
  },
  assurance: {
    owner: 'Tout, y compris l’offre, les comptes et l’équipe.',
    assistant: 'Répond aux demandes et voit les billets assurés. Ne change pas l’offre.',
    accountant: '',
  },
};

/** Les personnes qui partagent cet espace, chacune avec son mot de passe et son rôle. */
export function Equipe({ initial, espace }: { initial: Team; espace: keyof typeof DROITS }) {
  const [team, setTeam] = useState(initial);
  const [retirer, setRetirer] = useState('');
  const [fait, setFait] = useState('');
  const { busy, error, run } = useAction();
  const droits = DROITS[espace];
  const roles = (Object.keys(ROLES) as Access[]).filter((r) => r !== (espace === 'admin' ? 'owner' : espace === 'assurance' ? 'accountant' : ''));
  const [role, setRole] = useState<Access>('assistant');
  const agir = (path: string, method: string, body?: unknown) => {
    setFait('');
    return run(async () => {
      setTeam(await send<Team>(`/team${path}`, method, body));
      setRetirer('');
    });
  };
  return (
    <>
      <section className="carte bloc">
        <h2>Inviter quelqu’un</h2>
        <form
          className="versement"
          onSubmit={async (x) => {
            x.preventDefault();
            const form = x.currentTarget;
            const email = String(new FormData(form).get('email'));
            if (await agir('/invitations', 'POST', { email, access: role })) {
              form.reset();
              setFait(`Invitation envoyée à ${email.trim()}. Elle est valable 7 jours.`);
            }
          }}
        >
          <label>
            Adresse e-mail
            <input name="email" type="email" required maxLength={200} disabled={busy} />
          </label>
          <label>
            Rôle
            <select value={role} disabled={busy} onChange={(e) => setRole(e.target.value as Access)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLES[r]}
                </option>
              ))}
            </select>
          </label>
          <p className="aide tout">{droits[role]}</p>
          <div className="gestes tout">
            <button className="btn or" disabled={busy}>
              Envoyer l’invitation
            </button>
          </div>
        </form>
        <p className="aide" role="status">
          {fait}
        </p>
        <p className="erreur" role="alert">
          {error}
        </p>
      </section>
      <section className="carte bloc">
        <h2>Équipe</h2>
        <div className="tableau">
          <table className="equipe">
            <thead>
              <tr>
                <th>Personne</th>
                <th className="opt">Depuis</th>
                <th>Rôle</th>
                <th>
                  <span className="vh">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {team.people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>
                      {p.name}
                      {p.me && ' (vous)'}
                    </b>
                    <small>{p.email}</small>
                  </td>
                  <td className="opt date">{p.createdAt && petiteDate(p.createdAt)}</td>
                  <td>
                    {p.me ? (
                      ROLES[p.access]
                    ) : (
                      <select aria-label={`Rôle de ${p.name}`} value={p.access} disabled={busy} onChange={(e) => agir(`/${p.id}`, 'PUT', { access: e.target.value })}>
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {ROLES[r]}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="n">
                    {!p.me &&
                      (retirer === p.id ? (
                        <span className="gestes fin">
                          <button type="button" className="btn or" disabled={busy} onClick={() => agir(`/${p.id}`, 'DELETE')}>
                            Retirer {p.name}
                          </button>
                          <button type="button" className="btn cl" disabled={busy} onClick={() => setRetirer('')}>
                            Garder
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="plus" aria-label={`Retirer ${p.name}`} onClick={() => setRetirer(p.id)}>
                          Retirer
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
              {team.waiting.map((w) => (
                <tr key={w.id}>
                  <td>
                    <b>{w.email}</b>
                    <small>{w.expired ? 'Invitation expirée' : `Invitation envoyée, valable jusqu’au ${petiteDate(w.expiresAt)}`}</small>
                  </td>
                  <td className="opt" />
                  <td>{ROLES[w.access]}</td>
                  <td className="n">
                    <button type="button" className="plus" disabled={busy} aria-label={`Annuler l’invitation de ${w.email}`} onClick={() => agir(`/invitations/${w.id}`, 'DELETE')}>
                      Annuler
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="carte bloc">
        <h2>Ce que chacun peut faire</h2>
        <dl className="droits">
          {roles.map((r) => (
            <div key={r}>
              <dt>{ROLES[r]}</dt>
              <dd>{droits[r]}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
