import type { Me } from '@/lib/api';
import type { NavLink } from './Sidebar';

/** `qui` : rôles qui voient ce lien, en plus du responsable. */
type Lien = NavLink & { qui?: Me['access'][] };
const pour = (me: Me, liens: Lien[]) => liens.filter((l) => me.access === 'owner' || l.qui?.includes(me.access)).map(({ href, text, icon, badge, groupe }): NavLink => ({ href, text, icon, badge, groupe }));

export const adminLinks = (me: Me, waiting: number, resales = 0) =>
  pour(me, [
    { href: '/admin', text: 'Vue d’ensemble', groupe: 'Pilotage', icon: 'accueil', qui: ['accountant'] },
    { href: '/admin/evenements', text: 'Événements', groupe: 'Pilotage', icon: 'evenements', badge: me.access === 'accountant' ? 0 : waiting, qui: ['assistant', 'accountant'] },
    { href: '/admin/salles', text: 'Salles', groupe: 'Pilotage', icon: 'salles' },
    { href: '/admin/ventes', text: 'Ventes', groupe: 'Finances', icon: 'ventes', qui: ['accountant'] },
    { href: '/admin/tranches', text: 'Plusieurs fois', groupe: 'Finances', icon: 'argent', qui: ['accountant'] },
    { href: '/admin/reventes', text: 'Reventes', groupe: 'Finances', icon: 'partage', badge: me.access === 'accountant' ? 0 : resales, qui: ['accountant'] },
    { href: '/admin/reversements', text: 'Reversements', groupe: 'Finances', icon: 'reversements', qui: ['accountant'] },
    { href: '/admin/remboursements', text: 'Remboursements', groupe: 'Finances', icon: 'remboursements', qui: ['accountant'] },
    { href: '/admin/organisateurs', text: 'Organisateurs', groupe: 'Réseau', icon: 'organisateurs', qui: ['accountant'] },
    { href: '/admin/partenaires', text: 'Partenaires de scan', groupe: 'Réseau', icon: 'scan' },
    { href: '/admin/acheteurs', text: 'Acheteurs', groupe: 'Public', icon: 'acheteurs', qui: ['accountant'] },
    { href: '/admin/spectateurs', text: 'Spectateurs', groupe: 'Public', icon: 'spectateurs', qui: ['accountant'] },
    { href: '/admin/avis', text: 'Avis', groupe: 'Public', icon: 'avis' },
    { href: '/admin/messages', text: 'Messages', groupe: 'Public', icon: 'messages' },
    { href: '/admin/app', text: 'App mobile', groupe: 'Public', icon: 'mobile', qui: ['accountant'] },
    { href: '/admin/paiements', text: 'Moyens de paiement', groupe: 'Réglages', icon: 'paiements' },
    { href: '/admin/securite', text: 'Sécurité des billets', groupe: 'Réglages', icon: 'securite' },
    { href: '/admin/equipe', text: 'Équipe', groupe: 'Réglages', icon: 'equipe' },
    { href: '/admin/historique', text: 'Historique', groupe: 'Réglages', icon: 'historique' },
  ]);
export const organizerLinks = (me: Me) =>
  pour(me, [
    { href: '/organisateur', text: 'Vue d’ensemble', groupe: 'Pilotage', icon: 'accueil', qui: ['accountant'] },
    { href: '/organisateur/evenements', text: 'Événements', groupe: 'Pilotage', icon: 'evenements', qui: ['assistant', 'accountant'] },
    { href: '/organisateur/ventes', text: 'Ventes', groupe: 'Finances', icon: 'ventes', qui: ['accountant'] },
    { href: '/organisateur/reversements', text: 'Reversements', groupe: 'Finances', icon: 'reversements', qui: ['accountant'] },
    { href: '/organisateur/acheteurs', text: 'Acheteurs', groupe: 'Public', icon: 'acheteurs', qui: ['accountant'] },
    { href: '/organisateur/avis', text: 'Avis', groupe: 'Public', icon: 'avis', qui: ['assistant'] },
    { href: '/organisateur/equipe', text: 'Équipe', groupe: 'Réglages', icon: 'equipe' },
    { href: '/organisateur/historique', text: 'Historique', groupe: 'Réglages', icon: 'historique' },
  ]);
