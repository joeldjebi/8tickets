'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { send } from './client';
import { Icon, type ICONS } from './ico';

export type NavLink = { href: string; text: string; icon: keyof typeof ICONS; badge?: number };
/** Menu de gauche ; sur téléphone, il s'ouvre depuis la barre du haut. */
export function Sidebar({ name, email, links, compte }: { name: string; email: string; links: NavLink[]; compte: string }) {
  // La création d'un événement a sa propre adresse, hors du menu.
  const path = usePathname().replace(/^\/organisateur\/nouveau$/, '/organisateur/evenements');
  const [open, setOpen] = useState(false);
  // Le lien le plus précis gagne : /admin ne doit pas rester allumé sur /admin/ventes.
  const here =
    path === compte ? compte : links.filter((l) => path === l.href || path.startsWith(`${l.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);

  return (
    <>
      <div className="mobile">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="8Tickets" width={800} height={175} />
        <button aria-label="Ouvrir le menu" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(true)}>
          <Icon name="menu" />
        </button>
      </div>
      {open && <button className="voile" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <aside className={`cotes${open ? ' ouvert' : ''}`} id="menu">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/logo.png" alt="8Tickets" width={800} height={175} />
        <nav aria-label="Votre espace">
          {links.map((l) => (
            <Link key={l.href} href={l.href} aria-current={l.href === here ? 'page' : undefined} onClick={() => setOpen(false)}>
              <Icon name={l.icon} />
              {l.text}
              {!!l.badge && (
                <b>
                  {l.badge}
                  <span className="vh"> à valider</span>
                </b>
              )}
            </Link>
          ))}
        </nav>
        <div className="bas">
          {/* Rechargement complet voulu : le site public a ses propres styles. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/">
            <Icon name="site" />
            Voir le site
          </a>
          <div className="moi">
            <i aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</i>
            <Link href={compte} title="Mon compte" aria-current={here === compte ? 'page' : undefined} onClick={() => setOpen(false)}>
              <b>{name}</b>
              {email}
            </Link>
            <button aria-label="Se déconnecter" title="Se déconnecter" onClick={() => send('/auth/logout').finally(() => window.location.assign('/connexion'))}>
              <Icon name="sortie" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
