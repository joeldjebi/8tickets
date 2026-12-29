'use client';

import { useEffect } from 'react';

/** Garde la page sur le téléphone pour l'ouvrir sans réseau, et l'écran allumé. */
export function useTelephone(portee: '/controle/' | '/billet/') {
  useEffect(() => {
    let lampe: WakeLockSentinel | undefined, fini = false;
    const allumer = async () => {
      if (document.hidden || fini) return;
      lampe = await navigator.wakeLock?.request('screen').catch(() => undefined);
      if (fini) void lampe?.release();
    };
    void allumer();
    // Le système éteint la demande quand on quitte la page : on la refait au retour.
    document.addEventListener('visibilitychange', allumer);
    void (async () => {
      const reg = await navigator.serviceWorker?.register('/hors-ligne.js', { scope: portee }).catch(() => undefined);
      if (!reg) return;
      await document.fonts.ready;
      const agent = reg.active ?? reg.waiting ?? reg.installing;
      agent?.postMessage([location.href, ...performance.getEntriesByType('resource').map((r) => r.name)]);
    })();
    return () => {
      fini = true;
      document.removeEventListener('visibilitychange', allumer);
      void lampe?.release();
    };
  }, [portee]);
}
const abidjan = (options: Intl.DateTimeFormatOptions) => (iso: string | number) =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan', ...options });
export const jour = abidjan({ weekday: 'long', day: 'numeric', month: 'long' });
export const heure = (iso: string | number) => new Date(iso).toISOString().slice(11, 16).replace(':', ' h ');
