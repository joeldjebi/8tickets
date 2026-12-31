'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { francs } from './format';
import type { ReglesRevente as Regles, ReventeEvenement } from './types-reventes';
import { Chiffre, Groupe, Rangee } from './ui';

type Nombre = 'markupPercent' | 'feePercent' | 'organizerPercent' | 'closeHours';
const CHAMPS: [Nombre, string, string, string][] = [
  ['markupPercent', 'Frais de revente', 'Ajoutés au prix du billet. Le nouvel acheteur les paie.', '%'],
  ['feePercent', 'Frais de l’opérateur', 'Retirés de ce que reçoit l’ancien propriétaire.', '%'],
  ['organizerPercent', 'Part de l’organisateur', 'Ce que vous lui laissez sur les frais de revente. 0 : tout reste à 8Tickets.', '%'],
  ['closeHours', 'Fin des reventes', 'Après, les billets non vendus restent à leurs propriétaires.', 'heures avant'],
];
const ecrire = (n: number) => String(n).replace('.', ',');
const lire = (t: string) => (t.trim() ? Number(t.replace(/\s/g, '').replace(',', '.')) : NaN);
const EXEMPLE = 10_000;

export const Bascule = ({ nom, oui, non, valeur, change, busy = false }: { nom: string; oui: string; non: string; valeur: boolean; change: (v: boolean) => void; busy?: boolean }) => (
  <label className="bascule">
    <input type="checkbox" role="switch" aria-label={nom} checked={valeur} disabled={busy} onChange={(e) => change(e.target.checked)} />
    <span>{valeur ? oui : non}</span>
  </label>
);

export function ReglesRevente({ regles }: { regles: Regles }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [r, setR] = useState(regles);
  const [n, setN] = useState(() => Object.fromEntries(CHAMPS.map(([k]) => [k, ecrire(regles[k])])) as Record<Nombre, string>);
  const [fait, setFait] = useState(false);
  const valide = CHAMPS.every(([k]) => !Number.isNaN(lire(n[k])));
  const part = (p: number, xof: number) => Math.ceil((xof * p) / 100);
  const plus = part(lire(n.markupPercent), EXEMPLE);
  const moins = part(lire(n.feePercent), EXEMPLE);
  return (
    <form
      className="regles-tranches"
      onChange={() => setFait(false)}
      onSubmit={(e) => {
        e.preventDefault();
        if (valide)
          void run(async () => {
            await send('/admin/resales/rules', 'PUT', { ...r, ...Object.fromEntries(CHAMPS.map(([k]) => [k, lire(n[k])])) });
            setFait(true);
            router.refresh();
          });
      }}
    >
      <Groupe titre="Activation" note="Pour tout 8Tickets. Chaque événement a ensuite son propre bouton.">
        <Rangee titre="Revente de billets" aide={r.on ? 'Possible sur les événements où elle est ouverte.' : 'Coupée partout : personne ne peut revendre ni acheter en revente.'}>
          <Bascule nom="Activer la revente" oui="Activée" non="Désactivée" valeur={r.on} change={(on) => setR({ ...r, on })} />
        </Rangee>
        <Rangee titre="Votre accord" aide={r.manual ? 'Chaque demande attend votre réponse avant d’être publique.' : 'Les billets passent en vente tout de suite, sans vous attendre.'}>
          <Bascule nom="Confirmer chaque revente" oui="Une par une" non="Automatique" valeur={r.manual} change={(manual) => setR({ ...r, manual })} />
        </Rangee>
        <Rangee titre="Quand les proposer" aide={r.soldOutOnly ? 'Seulement quand la catégorie est complète : les places de l’organisateur partent d’abord.' : 'À côté des places de l’organisateur, même s’il en reste.'}>
          <Bascule nom="Seulement quand c’est complet" oui="Catégorie complète" non="À tout moment" valeur={r.soldOutOnly} change={(soldOutOnly) => setR({ ...r, soldOutOnly })} />
        </Rangee>
      </Groupe>
      <Groupe titre="Les chiffres" note="Ils valent pour les prochaines demandes. Celles déjà faites ne changent pas.">
        {CHAMPS.map(([k, nom, aide, unite]) => (
          <Rangee key={k} titre={nom} aide={aide}>
            <div className="commission">
              <label>
                <span className="vh">{nom}</span>
                <input type="text" inputMode="decimal" value={n[k]} aria-invalid={Number.isNaN(lire(n[k]))} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
              </label>
              <span>{unite}</span>
            </div>
          </Rangee>
        ))}
        {valide && (
          <p className="avis">
            Exemple, pour un billet à {francs(EXEMPLE)} : le nouvel acheteur paie {francs(EXEMPLE + plus)}, l’ancien propriétaire reçoit {francs(EXEMPLE - moins)}.
          </p>
        )}
        {lire(n.feePercent) === 0 && <p className="avis">Les frais de l’opérateur sont à 0 % : rien ne sera retiré au client. Écrivez ici le taux exact de FineoPay.</p>}
      </Groupe>
      <div className="valider">
        <button className="btn or" disabled={busy || !valide}>
          {busy ? 'Un instant…' : 'Enregistrer les règles'}
        </button>
        <p className={error || !valide ? 'erreur' : 'aide'} role="status">
          {error || (!valide ? 'Une case est vide ou n’est pas un nombre.' : fait ? 'Enregistré.' : '')}
        </p>
      </div>
    </form>
  );
}

/** L'interrupteur d'un événement. `sa` : ce qu'il coupe, l'organisateur ne peut pas le rouvrir. */
export function ReventeDe({ id, donnees: d, sa, lecture }: { id: string; donnees: ReventeEvenement; sa: boolean; lecture: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const possible = sa || d.allowed;
  const aide = !d.general
    ? sa
      ? 'La revente est désactivée pour tout 8Tickets. Activez-la d’abord dans « Paramètres », puis « Revente de billets ».'
      : '8Tickets n’a pas encore activé la revente.'
    : !possible
      ? '8Tickets ne la permet pas pour cet événement.'
      : d.on
        ? `Un client qui ne peut pas venir remet son billet en vente${d.soldOutOnly ? ' quand sa catégorie est complète' : ''}, jusqu’à ${d.closeHours} h avant l’événement.`
        : 'Un client qui ne peut pas venir ne peut pas revendre son billet ici.';
  return (
    <>
      <Groupe titre="Revente" note={sa ? 'Si vous la fermez ici, l’organisateur ne peut pas la rouvrir.' : 'Votre vente ne change pas : vous gardez tout l’argent de la première vente.'}>
        <Rangee titre="Revente entre clients" aide={aide} erreur={error}>
          <Bascule
            nom="Revente entre clients"
            oui="Ouverte"
            non="Fermée"
            valeur={d.on}
            busy={busy || lecture || (!possible && !d.on)}
            change={(on) =>
              void run(async () => {
                await send(`/organizer/events/${id}/resale`, 'PUT', { on });
                router.refresh();
              })
            }
          />
        </Rangee>
        <p className="aide">
          Le nouvel acheteur paie le prix du billet plus {ecrire(d.markupPercent)} % de frais de revente.
          {d.organizerPercent > 0 ? ` L’organisateur reçoit ${ecrire(d.organizerPercent)} % de ces frais.` : ''} L’ancien QR code ne marche plus, le nouvel acheteur en reçoit un neuf.
        </p>
      </Groupe>
      <div className="chiffres trois">
        <Chiffre nom="Demandes à confirmer" valeur={String(d.requested)} note="8Tickets répond au client" />
        <Chiffre nom="En revente" valeur={String(d.listed)} />
        <Chiffre nom="Revendus" valeur={String(d.sold)} note={d.organizerXof ? `${francs(d.organizerXof)} pour l’organisateur` : 'Vos chiffres de vente ne changent pas'} />
      </div>
    </>
  );
}
