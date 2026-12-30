'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { hour, petiteDate } from './format';
import type { Annonces, ReglesAnnonces } from './types-app';
import { Groupe, Rangee } from './ui';

type Cle = Exclude<keyof ReglesAnnonces, 'enabled'>;
const CHAMPS: [titre: string, aide: string, champs: [Cle, string, string][]][] = [
  [
    'Heures d’envoi',
    'Heure d’Abidjan. En dehors, l’annonce attend le matin suivant.',
    [
      ['fromHour', 'de', 'h'],
      ['toHour', 'à', 'h'],
    ],
  ],
  ['Attente avant l’envoi', 'Les événements validés pendant ce temps partent dans la même notification.', [['waitMinutes', '', 'minutes']]],
  ['Annonces par jour, au plus', 'Au-delà, les événements sont groupés dans l’annonce du lendemain.', [['perDay', '', 'par jour']]],
];
const CLES: Cle[] = ['fromHour', 'toHour', 'waitMinutes', 'perDay'];
const lire = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : NaN);

/** Ce qui partira tout seul, et quand. */
export function AnnoncesAuto({ rules, waiting, next }: Annonces) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <>
      <section className="carte bloc">
        <h2>Prochaine annonce</h2>
        {!waiting.length || !next ? (
          <p className="rien">{rules.enabled ? 'Aucun événement n’attend. Le prochain que vous validez s’affichera ici.' : 'Les annonces sont coupées.'}</p>
        ) : (
          <>
            <p className="aide">
              Envoi prévu le {petiteDate(next)} à {hour(next)}, {waiting.length > 1 ? 'en une seule notification' : 'avec un accès direct à l’événement'}.
            </p>
            <div className="tableau">
              <table>
                <thead>
                  <tr>
                    <th>Événement</th>
                    <th className="opt">Date</th>
                    <th>
                      <span className="vh">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {waiting.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <Link href={`/admin/evenements/${e.id}`}>{e.title}</Link>
                      </td>
                      <td className="opt date">{petiteDate(e.startsAt)}</td>
                      <td>
                        <button type="button" className="plus" disabled={busy} onClick={() => void run(() => send(`/admin/announcements/${e.id}`, 'DELETE')).then(() => router.refresh())}>
                          Ne pas l’annoncer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="erreur" role="alert">
          {error}
        </p>
      </section>
      <p className="aide">
        Les heures d’envoi et le nombre d’annonces se règlent dans <Link href="/admin/parametres/annonces">Paramètres</Link>.
      </p>
    </>
  );
}

/** Les règles de la notification envoyée quand un événement est validé. `attente` : événements pas encore annoncés. */
export function ReglesAnnoncesAuto({ rules, attente }: { rules: ReglesAnnonces; attente: number }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [actif, setActif] = useState(rules.enabled);
  const [n, setN] = useState(() => Object.fromEntries(CLES.map((k) => [k, String(rules[k])])) as Record<Cle, string>);
  const [fait, setFait] = useState(false);
  const valide = CLES.every((k) => !Number.isNaN(lire(n[k])));
  const change = actif !== rules.enabled || CLES.some((k) => lire(n[k]) !== rules[k]);
  return (
    <form
      onChange={() => setFait(false)}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valide) return;
        if (!actif && attente > 0 && !confirm('Couper les annonces ? Les événements qui attendent ne seront pas annoncés.')) return;
        void run(async () => {
          await send('/admin/announcements/rules', 'PUT', { enabled: actif, ...Object.fromEntries(CLES.map((k) => [k, lire(n[k])])) });
          setFait(true);
          router.refresh();
        });
      }}
    >
      <Groupe titre="Nouveaux événements" note="Seules les personnes qui ont dit oui aux nouveautés dans l’app reçoivent ces annonces.">
        <Rangee titre="Annonce automatique" aide={actif ? 'Chaque événement que vous validez est annoncé. Vous pouvez dire non au moment de le publier.' : 'Aucun événement n’est annoncé.'}>
          <label className="bascule">
            <input type="checkbox" role="switch" aria-label="Annonce automatique" checked={actif} onChange={(e) => setActif(e.target.checked)} />
            <span>{actif ? 'Active' : 'Coupée'}</span>
          </label>
        </Rangee>
        {CHAMPS.map(([titre, aide, champs]) => (
          <Rangee key={titre} titre={titre} aide={aide}>
            <div className="commission">
              {champs.map(([k, avant, apres]) => (
                <span key={k} className="commission">
                  {avant && <span>{avant}</span>}
                  <label className="court">
                    <span className="vh">
                      {titre} {avant}
                    </span>
                    <input type="text" inputMode="numeric" value={n[k]} aria-invalid={Number.isNaN(lire(n[k]))} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
                  </label>
                  <span>{apres}</span>
                </span>
              ))}
            </div>
          </Rangee>
        ))}
        <button className="btn or" disabled={busy || !valide || !change}>
          {busy ? 'Un instant…' : 'Enregistrer'}
        </button>
        <p className={error || !valide ? 'erreur' : 'aide'} role="status">
          {error || (!valide ? 'Une case est vide ou n’est pas un nombre.' : fait ? 'Enregistré.' : '')}
        </p>
      </Groupe>
    </form>
  );
}
