'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import './confort.css';
import { ecrire, Enregistrer, lire, Nombre } from './Assurances';
import { send } from './client';
import { francs, nombre, petiteDate, plural } from './format';
import { Bascule } from './ReglesRevente';
import type { Cas, MonOffre } from './types-assurances';
import { Groupe, Rangee } from './ui';

/** Les cas habituels se lisent à la suite de « Remboursé à 100 % si le client… ». */
const PHRASES: Record<string, string> = { maladie: 'est malade ou blessé', accident: 'a eu un accident', deces: 'a perdu un proche', vol: 'a son vol annulé' };
const EXEMPLE = 10_000;

/** Ce que la compagnie décide seule : son prix, ses événements, ses cas. */
export function OffreAssurance({ offre: o }: { offre: MonOffre }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [taux, setTaux] = useState(o.offerAt ? ecrire(o.ratePercent) : '');
  const [mini, setMini] = useState(nombre(o.minPriceXof));
  const [heures, setHeures] = useState(String(o.closeHours));
  const [tous, setTous] = useState(!o.events.length);
  const [pris, setPris] = useState(o.events);
  const propres = o.cases.filter((c) => !o.usual.some((u) => u.code === c.code));
  const [cas, setCas] = useState<(Cas & { on: boolean })[]>(() => [...o.usual.map((u) => ({ ...(o.cases.find((c) => c.code === u.code) ?? u), on: o.cases.some((c) => c.code === u.code) })), ...propres.map((c) => ({ ...c, on: true }))]);
  const [fait, setFait] = useState(false);
  const valide = [taux, mini, heures].every((n) => !Number.isNaN(lire(n)));
  const changer = (code: string, quoi: Partial<Cas & { on: boolean }>) => {
    setFait(false);
    setCas(cas.map((c) => (c.code === code ? { ...c, ...quoi } : c)));
  };
  const t = lire(taux);
  return (
    <form
      className="regles-tranches empile"
      onChange={() => setFait(false)}
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          if (!tous && !pris.length) throw new Error('Choisissez au moins un événement, ou « Tous ».');
          await send('/insurer/offer', 'PUT', { ratePercent: t, minPriceXof: lire(mini), closeHours: lire(heures), events: tous ? [] : pris, cases: cas.filter((c) => c.on).map(({ code, label, proof }) => ({ code, label, proof })) });
          setFait(true);
          router.refresh();
        });
      }}
    >
      <Groupe titre="Le prix" note="">
        <Rangee
          titre="Votre taux"
          aide={`${ecrire(o.maxPercent)} % au plus.${t > 0 ? ` Pour un billet à ${francs(EXEMPLE)}, le client paie ${francs(Math.ceil((EXEMPLE * t) / 100))}.` : ''} 8Tickets en garde ${ecrire(o.commissionPercent)} %.`}
        >
          <Nombre nom="Votre taux" unite="%" valeur={taux} change={setTaux} />
        </Rangee>
        <Rangee titre="Prix minimum du billet" aide="En dessous, l’assurance n’est pas proposée.">
          <Nombre nom="Prix minimum du billet" unite="F" valeur={mini} change={setMini} />
        </Rangee>
        <Rangee titre="Événements couverts" aide={tous ? 'Facultatif. Sans choix, tous les événements.' : `${plural(pris.length, 'événement choisi', 'événements choisis')}. Les prochains ne seront pas couverts d’office.`}>
          <label>
            <span className="vh">Événements couverts</span>
            <select value={tous ? 'tous' : 'choix'} onChange={(e) => setTous(e.target.value === 'tous')}>
              <option value="tous">Tous</option>
              <option value="choix">Ceux que je choisis</option>
            </select>
          </label>
        </Rangee>
        {!tous && (
          <fieldset className="cases liste">
            <legend className="vh">Événements</legend>
            {o.choices.map((c) => (
              <label key={c.id}>
                <input type="checkbox" checked={pris.includes(c.id)} onChange={(e) => setPris(e.target.checked ? [...pris, c.id] : pris.filter((i) => i !== c.id))} />
                <span>
                  {c.title}
                  <small>{petiteDate(c.startsAt)}</small>
                </span>
              </label>
            ))}
            {!o.choices.length && <p className="aide">Aucun événement en ligne pour le moment.</p>}
          </fieldset>
        )}
      </Groupe>
      <Groupe titre="Remboursé à 100 % si le client…" note="">
        {cas.map((c) =>
          PHRASES[c.code] ? (
            <Rangee key={c.code} titre={PHRASES[c.code]} aide={c.proof}>
              <Bascule nom={PHRASES[c.code]} oui="Oui" non="Non" valeur={c.on} change={(on) => changer(c.code, { on })} />
            </Rangee>
          ) : (
            <div className="rangee moncas" key={c.code}>
              <div>
                <label>
                  Le cas
                  <input required minLength={2} maxLength={60} value={c.label} placeholder="Convocation au tribunal" onChange={(e) => changer(c.code, { label: e.target.value })} />
                </label>
                <label>
                  Le justificatif
                  <input required minLength={2} maxLength={80} value={c.proof} placeholder="Copie de la convocation" onChange={(e) => changer(c.code, { proof: e.target.value })} />
                </label>
              </div>
              <button type="button" className="btn cl" onClick={() => setCas(cas.filter((x) => x.code !== c.code))}>
                Retirer
              </button>
            </div>
          ),
        )}
        <Rangee titre="Un autre cas" aide="Le client le verra avec le justificatif à donner.">
          <button type="button" className="btn cl" disabled={cas.length >= 12} onClick={() => setCas([...cas, { code: `cas-${Date.now().toString(36)}`, label: '', proof: '', on: true }])}>
            Ajouter un cas
          </button>
        </Rangee>
        <Rangee titre="Dernier moment pour demander" aide="Avant le début de l’événement">
          <Nombre nom="Dernier moment pour demander" unite="heures" valeur={heures} change={setHeures} />
        </Rangee>
      </Groupe>
      <Enregistrer busy={busy} valide={valide} texte="Enregistrer mon offre" message={fait ? 'Enregistré.' : ''} erreur={error} />
    </form>
  );
}
