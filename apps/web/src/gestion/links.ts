import type { Me } from '@/lib/api';
import type { NavLink } from './Sidebar';

/** `qui` : rôles qui voient ce lien, en plus du responsable. */
type Lien = NavLink & { qui?: Me['access'][] };
const pour = (me: Me, liens: Lien[]) => liens.filter((l) => me.access === 'owner' || l.qui?.includes(me.access)).map(({ href, text, icon, badge }): NavLink => ({ href, text, icon, badge }));

export const adminLinks = (me: Me, waiting: number) =>
  pour(me, [
    { href: '/admin', text: 'Tableau de bord', icon: 'accueil', qui: ['accountant'] },
    { href: '/admin/evenements', text: 'Événements', icon: 'evenements', badge: me.access === 'accountant' ? 0 : waiting, qui: ['assistant', 'accountant'] },
    { href: '/admin/salles', text: 'Salles', icon: 'salles' },
    { href: '/admin/organisateurs', text: 'Organisateurs', icon: 'organisateurs', qui: ['accountant'] },
    { href: '/admin/ventes', text: 'Ventes', icon: 'ventes', qui: ['accountant'] },
    { href: '/admin/acheteurs', text: 'Acheteurs', icon: 'acheteurs', qui: ['accountant'] },
    { href: '/admin/spectateurs', text: 'Spectateurs', icon: 'spectateurs', qui: ['accountant'] },
    { href: '/admin/app', text: 'App mobile', icon: 'mobile', qui: ['accountant'] },
    { href: '/admin/avis', text: 'Avis', icon: 'avis' },
    { href: '/admin/reversements', text: 'Reversements', icon: 'reversements', qui: ['accountant'] },
    { href: '/admin/remboursements', text: 'Remboursements', icon: 'remboursements', qui: ['accountant'] },
    { href: '/admin/messages', text: 'Messages', icon: 'messages' },
    { href: '/admin/paiements', text: 'Moyens de paiement', icon: 'paiements' },
    { href: '/admin/securite', text: 'Sécurité des billets', icon: 'securite' },
    { href: '/admin/partenaires', text: 'Partenaires de scan', icon: 'scan' },
    { href: '/admin/equipe', text: 'Équipe', icon: 'equipe' },
    { href: '/admin/historique', text: 'Historique', icon: 'historique' },
  ]);
export const organizerLinks = (me: Me) =>
  pour(me, [
    { href: '/organisateur', text: 'Tableau de bord', icon: 'accueil', qui: ['accountant'] },
    { href: '/organisateur/evenements', text: 'Événements', icon: 'evenements', qui: ['assistant', 'accountant'] },
    { href: '/organisateur/ventes', text: 'Ventes', icon: 'ventes', qui: ['accountant'] },
    { href: '/organisateur/acheteurs', text: 'Acheteurs', icon: 'acheteurs', qui: ['accountant'] },
    { href: '/organisateur/avis', text: 'Avis', icon: 'avis', qui: ['assistant'] },
    { href: '/organisateur/reversements', text: 'Reversements', icon: 'reversements', qui: ['accountant'] },
    { href: '/organisateur/equipe', text: 'Équipe', icon: 'equipe' },
    { href: '/organisateur/historique', text: 'Historique', icon: 'historique' },
  ]);
