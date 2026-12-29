import type { Access, Status } from '@/lib/api';

export const STATUS: Record<Status, string> = {
  draft: 'Brouillon',
  submitted: 'En attente',
  published: 'En ligne',
  rejected: 'À corriger',
  cancelled: 'Annulé',
};
export const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Abidjan' });
export const hour = (iso: string) => iso.slice(11, 16).replace(':', '\u00a0h\u00a0');
/** Un seul séparateur de milliers partout : l'espace fine disparaît dans les gros titres. */
export const nombre = (n: number) => n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0');
export const francs = (n: number) => `${nombre(n)}\u00a0F`;
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Abidjan' });
/** Pour les tableaux : « 26 déc. 2026 ». */
export const petiteDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Abidjan' });
export const places = (e: { ticketTypes: { capacity: number }[] }) => e.ticketTypes.reduce((n, t) => n + t.capacity, 0);
export const plural = (n: number, one: string, many: string) => `${nombre(n)} ${n > 1 ? many : one}`;
export const ROLES: Record<Access, string> = { owner: 'Responsable', assistant: 'Assistant', accountant: 'Comptable' };
export const METHODS: Record<string, string> = { orange: 'Orange Money', mtn: 'MTN MoMo', moov: 'Moov Money', wave: 'Wave', card: 'Carte bancaire' };
export const PROVIDERS: Record<string, string> = { fineopay: 'FineoPay', simulator: 'Simulateur' };
export const weekday = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', timeZone: 'Africa/Abidjan' });
/** Haut de l'échelle : 1, 2 ou 5 suivi de zéros. */
export const rond = (n: number) => {
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 5, 10].find((k) => k * p >= n)! * p;
};
/** Pour ce qui se compte : la demi-graduation reste un nombre entier. */
export const rondPair = (n: number) => rond(n) + (rond(n) % 2);
