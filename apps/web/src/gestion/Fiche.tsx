import type { EventSummary, ManagedEvent, Protection, Venue } from '@/lib/api';
import { Actions } from './Actions';
import { Annulation, BilanAnnulation } from './Annulation';
import { BilletsPapier } from './BilletsPapier';
import { Commission } from './Commission';
import { Controle } from './Controle';
import { EmailClient } from './EmailClient';
import { EventForm } from './EventForm';
import { francs, hour, nombre, places, shortDay, weekday } from './format';
import { Icon } from './ico';
import { Invites } from './Invites';
import { compter } from './papier';
import { Plafond } from './Plafond';
import { PlanSalle } from './PlanSalle';
import { Promotion } from './Promotion';
import { Reductions } from './Reductions';
import { ProtectionBillets } from './ProtectionBillets';
import { ReglagesPapier, ReglagesPortes } from './ReglagesPlaces';
import { Report } from './Report';
import { Tranches } from './Tranches';
import { AssuranceDe } from './Assurances';
import { ReventeDe } from './ReglesRevente';
import type { AssuranceEvenement } from './types-assurances';
import type { ReventeEvenement } from './types-reventes';
import type { TranchesEvenement } from './types-tranches';
import { moment, Rayons, rayons, Resume, Situation } from './Taches';
import { Une } from './Une';
import { Vente } from './Vente';
import { Chiffre, Etat, Groupe, Rangee, Remplissage, Titre } from './ui';

/**
 * Page d'un événement : à modifier s'il est en brouillon, à suivre sinon.
 * En ligne, une phrase dit où il en est, puis chaque chose à faire a sa propre page (`onglet`).
 * `email`, `defaultRate`, `freeGeneral` et `promosGeneral` : réglages généraux, donnés au super admin seulement. `agents` : nombre de personnes qui peuvent scanner.
 */
export function Fiche({ event: e, halls, owner, direct = false, base, email, defaultRate, freeGeneral, promosGeneral, protection, onglet, lecture = false, bilan, agents, now, tranches, revente, assurance }: { assurance?: AssuranceEvenement; revente?: ReventeEvenement; tranches?: TranchesEvenement; event: ManagedEvent; halls: Venue[]; owner: boolean; direct?: boolean; base: string; email?: boolean; defaultRate?: number; freeGeneral?: number; promosGeneral?: boolean; protection?: Protection; onglet?: string; lecture?: boolean; bilan?: EventSummary; agents?: number; now: number }) {
  const sa = email !== undefined;
  const editable = owner && (e.status === 'draft' || e.status === 'rejected');
  // Absent quand on regarde en assistant : le serveur ne l'envoie pas.
  const argent = e.revenueXof !== undefined;
  const papier = compter(e.plan, e.paper);
  const chemin = `${base}/${e.id}`;
  const quand = moment(e, now);
  const liste = rayons(e, { owner, sa, admin: direct, lecture, quand });
  const tache = liste.flatMap((r) => r.taches).find((t) => t.cle === onglet && !t.page);
  const commission = sa && (
    <>
      <Commission id={e.id} value={e.commissionPercent ?? null} general={e.commissionFollowed ?? defaultRate} parOrganisateur={e.commissionByOrganizer} />
      <Plafond id={e.id} value={e.freeMax} general={freeGeneral} used={e.freeUsed} />
      <Reductions id={e.id} value={e.promosAllowed} general={promosGeneral} />
    </>
  );
  const billets = (
    <>
      {protection && <ProtectionBillets event={e} general={protection} />}
      {email !== undefined && <EmailClient id={e.id} required={e.emailRequired} general={email} />}
    </>
  );
  const plafond = e.freeLimit !== undefined && (
    <div className="chiffres un">
      <Chiffre nom="Billets qu’on peut encore offrir ou imprimer" valeur={nombre(Math.max(0, e.freeLimit - (e.freeUsed ?? 0)))} note={`Sur ${nombre(e.freeLimit)} pour cet événement. ${sa ? 'Le nombre se change dans « Commission et plafond ».' : 'Il en faut plus ? Écrivez à 8Tickets.'}`} part={e.freeLimit ? Math.min(1, (e.freeUsed ?? 0) / e.freeLimit) : 1} />
    </div>
  );

  if (tache)
    return (
      <>
        <Titre titre={tache.nom} retour={[chemin, `Retour à « ${e.title} »`]} />
        <div className="tache">
          {sa && !owner && ['partage', 'promo', 'tranches', 'revente', 'invites', 'papier'].includes(tache.cle) && (
            <p className="avis">
              Cet événement appartient à <b>{e.organization}</b>. Ce que vous faites ici est noté dans son historique, au nom de 8Tickets.
            </p>
          )}
          {tache.cle === 'partage' && <Promotion event={e} argent={argent} vue="partage" />}
          {tache.cle === 'promo' && <Promotion event={e} argent={argent} vue="promo" createur={owner} />}
          {tache.cle === 'tranches' && tranches && <Tranches key={JSON.stringify(tranches.rules)} id={e.id} donnees={tranches} sa={sa} />}
          {tache.cle === 'revente' && revente && <ReventeDe id={e.id} donnees={revente} sa={sa} lecture={lecture} />}
          {tache.cle === 'assurance' && assurance && <AssuranceDe id={e.id} donnees={assurance} />}
          {tache.cle === 'vente' && (
            <Groupe titre="Vente" note="Les billets déjà vendus restent valables, que la vente soit ouverte ou non.">
              <Vente key={`${e.salesOpen}${e.salesOpenAt}`} id={e.id} open={e.salesOpen} opensAt={e.salesOpenAt} owner={owner} />
            </Groupe>
          )}
          {tache.cle === 'invites' && (
            <>
              {plafond}
              <Invites event={e} />
            </>
          )}
          {tache.cle === 'papier' && (
            <>
              {plafond}
              <section className="reglages" id="garder">
                <header>
                  <h2>1. Gardez des places</h2>
                  <p>Choisissez celles que vous vendrez vous-même.</p>
                </header>
                <div>
                  <ReglagesPapier event={e} />
                </div>
              </section>
              <BilletsPapier key={JSON.stringify(e.paper)} event={e} base={base} />
            </>
          )}
          {tache.cle === 'entree' && <Controle eventId={e.id} />}
          {tache.cle === 'portes' && (
            <Groupe titre="Portes" note="Le billet dit au client par quelle porte passer.">
              <ReglagesPortes event={e} salle={halls.find((h) => h.id === e.venueId)?.plan.portes ?? e.plan.portes ?? []} />
            </Groupe>
          )}
          {tache.cle === 'modifier' && (
            <Groupe titre="Modifier" note="Ce que vous pouvez changer maintenant.">
              {sa && <Report key={`${e.startsAt}${e.venueName}`} event={e} />}
              {owner ? (
                <Rangee
                  titre={sa ? 'Titre, prix, affiche' : 'Titre, date, prix, affiche'}
                  aide={
                    e.sold
                      ? `Des places sont déjà vendues : ces informations ne peuvent plus changer.${sa ? '' : ' Pour une nouvelle date, écrivez à 8Tickets.'}`
                      : 'L’événement quitte le site pendant que vous le modifiez. Ensuite, vous le remettez en ligne.'
                  }
                >
                  {!e.sold && <Actions event={e} owner retrait />}
                </Rangee>
              ) : (
                <Rangee titre="Retirer du site" aide="L’organisateur reçoit votre explication et peut corriger. Impossible si des places sont déjà vendues.">
                  <Actions event={e} owner={false} lecture={lecture} retrait />
                </Rangee>
              )}
            </Groupe>
          )}
          {tache.cle === 'annuler' &&
            (sa ? (
              <Annulation event={e} />
            ) : (
              <Groupe titre="Annuler" note="S’il n’aura pas lieu, même plus tard.">
                <p>Écrivez à 8Tickets. Nous arrêtons la vente, nous prévenons vos clients et nous les remboursons.</p>
              </Groupe>
            ))}
          {tache.cle === 'argent' && (
            <Groupe titre="Argent" note="L’organisateur ne peut pas changer ces réglages.">
              {commission}
            </Groupe>
          )}
          {tache.cle === 'billets' && (
            <Groupe titre="Billets" note="Comment les clients reçoivent et présentent leurs billets.">
              {billets}
            </Groupe>
          )}
          {tache.cle === 'une' && (
            <Groupe titre="À la une" note="Pour donner plus de visibilité à cet événement.">
              <Une id={e.id} featured={e.featured} />
            </Groupe>
          )}
        </div>
      </>
    );

  return (
    <>
      <Titre titre={e.title} retour={[base, 'Événements']} etat={<Etat status={e.status} startsAt={e.startsAt} salesOpen={e.salesOpen} />} action={<Actions event={e} owner={owner} lecture={lecture} />}>
        {!editable && `${weekday(e.startsAt)} ${shortDay(e.startsAt)}, ${hour(e.startsAt)} · ${e.venueName}, ${e.commune}`}
      </Titre>
      {e.status === 'cancelled' && <BilanAnnulation event={e} bilan={bilan} admin={direct} />}
      {e.status === 'rejected' && e.rejectionReason && (
        <p className="motif">
          <b>À corriger :</b> {e.rejectionReason}
        </p>
      )}
      {!!e.sameDay?.length && (
        <p className="motif">
          <b>Même salle, même jour :</b> {e.sameDay.map((x) => `${x.title} (${x.organization}${x.hall === e.venueName ? '' : `, fiche « ${x.hall} »`})`).join(', ')}.
        </p>
      )}
      {!editable && e.status === 'submitted' && !e.hallConfirmed && (
        <p className="motif">
          <b>Salle à vérifier :</b> le plan de « {e.venueName} » doit être confirmé avant la mise en ligne.
        </p>
      )}
      {editable ? (
        <>
          <EventForm key={e.status} event={e} halls={halls} direct={direct} base={base} />
          {sa && (
            <Groupe titre="Réglages de 8Tickets" note="L’organisateur ne les voit pas.">
              {commission}
              {billets}
            </Groupe>
          )}
        </>
      ) : (
        <>
          <Situation event={e} chemin={chemin} liste={liste} quand={quand} agents={agents} now={now} />
          {e.status !== 'submitted' && <Resume event={e} total={places(e)} francs={francs} admin={direct && !owner} />}
          <Rayons chemin={chemin} liste={liste} />
          <details className="carte" open={e.status === 'submitted'}>
            <summary>
              <Icon name="suite" />
              Voir les détails : places, plan et description
            </summary>
              <div className="fiche apercu-ev">
                <section className="carte">
                  <h2>Places par catégorie</h2>
                  <div className="tableau">
                    <table>
                      <thead>
                        <tr>
                          <th>Catégorie</th>
                          <th className="n">Prix</th>
                          <th>Places vendues</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.ticketTypes.map((t, i) => (
                          <tr key={i}>
                            <td>
                              <span className="couleur" style={{ background: t.color }} />
                              {t.name}
                            </td>
                            <td className="n">{francs(t.priceXof)}</td>
                            <td>
                              <Remplissage sold={t.sold} room={t.capacity} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {e.plan.placement === 'libre' ? (
                    <p className="aide">Places non numérotées : chacun s’installe librement dans sa catégorie.</p>
                  ) : (
                    <PlanSalle plan={e.plan} zones={e.zones} colors={e.ticketTypes.map((t) => t.color)} papier={e.paper} />
                  )}
                  {papier > 0 && <p className="aide">{nombre(papier)} places sont gardées pour des billets papier, en gris sur le plan.</p>}
                </section>
                <div className="colonne">
                  <section className="carte">
                    <h2>Informations</h2>
                    {e.coverFile && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img className="affiche-ev" src={`/api/covers/${e.coverFile}`} alt={`Affiche ${e.title}`} width={e.coverWidth} height={e.coverHeight} />
                    )}
                    <dl className="fiche-infos">
                      <dt>Date</dt>
                      <dd>{shortDay(e.startsAt)}</dd>
                      <dt>Portes</dt>
                      <dd>{hour(e.doorsAt)}</dd>
                      <dt>Début</dt>
                      <dd>{hour(e.startsAt)}</dd>
                      <dt>Type</dt>
                      <dd>{e.category}</dd>
                      <dt>Organisateur</dt>
                      <dd>{e.organization}</dd>
                    </dl>
                    <p className="desc">{e.description}</p>
                  </section>
                </div>
              </div>
          </details>
        </>
      )}
    </>
  );
}
