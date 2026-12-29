'use client';

import { useRouter } from 'next/navigation';
import { useAction } from './action';
import { send } from './client';
import { francs, shortDay } from './format';
import { ReglesTranches } from './ReglesTranches';
import { SuiviTranches } from './SuiviTranches';
import type { Mode, TranchesEvenement } from './types-tranches';
import { Groupe, Rangee } from './ui';

/** Paiement en plusieurs fois d'un événement : le choix par catégorie, les règles (super admin), et qui paie comment. */
export function Tranches({ id, donnees: d, sa }: { id: string; donnees: TranchesEvenement; sa: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const r = d.rules;
  const possibles = d.categories.some((c) => c.possible);
  const choisir = (name: string, mode: Mode | null) =>
    run(async () => {
      await send(`/organizer/events/${id}/instalments`, 'PUT', { modes: { [name]: mode } });
      router.refresh();
    });
  return (
    <>
      <Groupe titre="Pour quels billets ?" note={r.allowed ? 'Choisissez, catégorie par catégorie. Le changement est enregistré tout de suite.' : 'Pas encore permis pour cet événement.'}>
        {!r.allowed ? (
          <p className="avis">{sa ? 'Le paiement en plusieurs fois est interdit pour cet événement. Autorisez-le dans les règles, plus bas.' : '8Tickets ne permet pas le paiement en plusieurs fois pour cet événement. Écrivez-nous si vous le souhaitez.'}</p>
        ) : (
          <>
            {!possibles && <p className="avis">Aucun billet n’atteint {francs(r.minPriceXof)}, le prix minimum pour payer en plusieurs fois.</p>}
            {d.categories.map((c) => (
              <Rangee
                key={c.name}
                titre={`${c.name}, ${francs(c.priceXof)}`}
                aide={
                  !c.possible
                    ? `Il faut un billet à ${francs(r.minPriceXof)} ou plus.`
                    : c.mode === 'free'
                      ? 'Le client n’a pas de place gardée. Nous le prévenons quand il en reste peu. S’il n’y en a plus, il est remboursé.'
                      : c.mode === 'reserved'
                        ? 'La place est gardée jusqu’à la date limite. S’il ne finit pas de payer, elle revient en vente.'
                        : 'Le client paie tout d’un coup.'
                }
              >
                {c.possible && (
                  <label>
                    <span className="vh">Paiement pour {c.name}</span>
                    <select value={c.mode ?? ''} disabled={busy} onChange={(e) => void choisir(c.name, (e.target.value || null) as Mode | null)}>
                      <option value="">En une seule fois</option>
                      <option value="free">Plusieurs fois, sans place gardée</option>
                      <option value="reserved">Plusieurs fois, avec place gardée</option>
                    </select>
                  </label>
                )}
              </Rangee>
            ))}
            <p className="erreur" role="alert">
              {error}
            </p>
            <p className="aide">
              Le client verse d’abord {String(r.firstPercent).replace('.', ',')} % du prix, puis le reste quand il veut, en {r.maxPayments} versements au plus. Tout doit être payé avant le {shortDay(d.deadline)}. Vous recevez l’argent quand le billet est entièrement payé.
            </p>
          </>
        )}
      </Groupe>
      <section className="carte bloc">
        <h2>Clients qui paient en plusieurs fois</h2>
        <SuiviTranches suivi={d} />
      </section>
      {sa && <ReglesTranches id={id} regles={r} propres={d.own} />}
    </>
  );
}
