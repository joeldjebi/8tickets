import Link from 'next/link';
import { AnnoncesAuto } from '@/gestion/AnnoncesAuto';
import { lire, versApi, type Recherche, type Valeurs } from '@/gestion/filtre';
import { Filtres } from '@/gestion/Filtres';
import { hour, nombre, petiteDate, plural } from '@/gestion/format';
import { Annuler, Redaction } from '@/gestion/Messages';
import { Pages } from '@/gestion/Tableaux';
import type { Annonces } from '@/gestion/types-app';
import type { Canal, Message, MessageList } from '@/gestion/types-messages';
import { Chiffre, Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole, type ManagedEvent } from '@/lib/api';

const CHEMIN = '/admin/messages';
const ETATS: Record<Message['status'], [string, string]> = {
  scheduled: ['Programmé', 'submitted'],
  sending: ['Envoi en cours', 'submitted'],
  sent: ['Envoyé', 'published'],
  failed: ['Échec', 'rejected'],
  cancelled: ['Annulé', ''],
};
const CHAMPS = [{ nom: 'vue', titre: 'État', tous: 'Tous les états', choix: Object.entries(ETATS).map(([v, [t]]) => [v, t] as [string, string]) }];

const vers = (m: Message) => {
  if (m.to === 'event') return `Acheteurs de ${m.event!.title}`;
  if (m.to === 'some') return m.people.length > 2 ? plural(m.people.length, 'personne', 'personnes') : m.people.map((p) => p.label).join(', ');
  return m.channel === 'mail' ? 'Tous les organisateurs' : m.kind === 'news' ? 'Tous ceux qui l’ont demandé' : 'Tous les porteurs de billets';
};
const Etat = ({ m }: { m: Message }) => <span className={`etat ${ETATS[m.status][1]}`}>{ETATS[m.status][0]}</span>;

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin');
  const [v, params] = await Promise.all([lire(searchParams), searchParams]);
  const onglets = (actif: string) => (
    <Onglets
      chemin={CHEMIN}
      actif={actif}
      liste={[
        ['push', 'Utilisateurs (app)'],
        ['mail', 'Organisateurs (e-mail)'],
        ['evenements', 'Nouveaux événements'],
      ]}
    />
  );
  if (v.onglet === 'evenements') {
    const annonces = await asUser<Annonces>('/admin/announcements');
    return (
      <>
        <Titre titre="Messages">Prévenez les utilisateurs de l’app à chaque nouvel événement, sans rien écrire.</Titre>
        {onglets('evenements')}
        {annonces && !annonces.ready && <p className="avis">Les notifications ne sont pas activées sur ce serveur : rien ne partira.</p>}
        {annonces && <AnnoncesAuto key={JSON.stringify(annonces.rules)} {...annonces} />}
      </>
    );
  }
  const canal: Canal = v.onglet === 'mail' ? 'mail' : 'push';
  const filtres: Valeurs = { q: v.q, vue: v.vue, page: v.page };
  const api = versApi(CHEMIN, filtres);
  const id = typeof params.modifier === 'string' && /^[\da-f-]{36}$/.test(params.modifier) ? params.modifier : '';
  const [r, choisi, events] = await Promise.all([asUser<MessageList>(`${api}${api.includes('?') ? '&' : '?'}channel=${canal}`), id ? asUser<Message>(`${CHEMIN}/${id}`) : null, asUser<ManagedEvent[]>('/admin/events')]);
  const modifie = choisi?.status === 'scheduled' && choisi.channel === canal ? choisi : undefined;
  const sorties = (events ?? [])
    .filter((e) => e.status === 'published')
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map(({ id, title, startsAt }) => ({ id, title, startsAt }));
  return (
    <>
      <Titre titre="Messages">Écrivez aux personnes qui ont l’app, ou aux organisateurs par e-mail.</Titre>
      {onglets(canal)}
      {r && (
        <div className={`chiffres ${canal === 'push' ? 'trois' : 'deux'}`}>
          {canal === 'push' ? (
            <>
              <Chiffre icone="ventes" nom="Avec un billet à venir" valeur={nombre(r.reach[0])} note="Téléphones qui reçoivent les informations" />
              <Chiffre icone="messages" nom="Nouveautés activées" valeur={nombre(r.reach[1])} note="Téléphones, avec ou sans achat" />
            </>
          ) : (
            <Chiffre icone="organisateurs" nom="Organisateurs" valeur={nombre(r.reach[0])} note="Comptes avec une adresse e-mail" />
          )}
          <Chiffre icone="historique" nom="Messages programmés" valeur={nombre(r.waiting)} />
        </div>
      )}
      <Redaction key={`${canal}${modifie?.id ?? ''}`} canal={canal} sorties={sorties} modifie={modifie} pret={r?.ready ?? true} enCours={!!r?.list.some((m) => m.status === 'sending')} />
      <Filtres champs={CHAMPS} valeurs={filtres} garde={{ onglet: canal }} chercher="Titre ou texte du message" />
      <section className="carte bloc">
        <h2>Historique</h2>
        {!r?.list.length ? (
          <p className="rien">{filtres.q || filtres.vue ? 'Aucun message ne correspond.' : 'Aucun message pour le moment.'}</p>
        ) : (
          <>
            <div className="tableau">
              <table>
                <thead>
                  <tr>
                    <th>Message</th>
                    <th className="opt">Destinataires</th>
                    <th className="opt">Date</th>
                    <th className="opt">État</th>
                    <th className="n">Envoyés</th>
                    <th className="opt">
                      <span className="vh">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {r.list.map((m) => {
                    const actions = m.status === 'scheduled' && (
                      <span className="gestes">
                        <Link className="plus" href={`${CHEMIN}?onglet=${canal}&modifier=${m.id}#ecrire`}>
                          Modifier
                        </Link>
                        <Annuler id={m.id} titre={m.title} />
                      </span>
                    );
                    return (
                      <tr key={m.id}>
                        <td className="extrait">
                          <b>{m.title}</b>
                          <small>{m.body}</small>
                          {m.open && <small>Ouvre {m.open.title}</small>}
                          <span className="mob">
                            <small>
                              {vers(m)}, {petiteDate(m.sendAt)} à {hour(m.sendAt)}
                            </small>
                            <Etat m={m} />
                            {actions}
                          </span>
                        </td>
                        <td className="opt">
                          {vers(m)}
                          {canal === 'push' && <small>{m.auto ? 'Annonce automatique' : m.kind === 'news' ? 'Nouveautés' : 'Information'}</small>}
                        </td>
                        <td className="opt date">
                          {petiteDate(m.sendAt)}
                          <small>{hour(m.sendAt)}</small>
                        </td>
                        <td className="opt">
                          <Etat m={m} />
                          {m.error && <small>{m.error}</small>}
                        </td>
                        <td className="n">
                          {['scheduled', 'cancelled'].includes(m.status) ? '–' : <b>{nombre(m.sent)}</b>}
                          {m.left > 0 && <small>{nombre(m.left)} en attente</small>}
                          {m.failed > 0 && <small>{plural(m.failed, 'échec', 'échecs')}</small>}
                        </td>
                        <td className="opt">{actions}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pages page={r.page} pages={r.pages} total={r.total} chemin={CHEMIN} valeurs={{ ...filtres, onglet: canal }} un="message" plusieurs="messages" />
          </>
        )}
      </section>
    </>
  );
}
