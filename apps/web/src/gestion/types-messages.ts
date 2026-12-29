export type Canal = 'push' | 'mail';
export type Cible = 'all' | 'event' | 'some';
export type Personne = { key: string; label: string; note?: string };
export interface Message {
  id: string;
  channel: Canal;
  kind: 'info' | 'news';
  title: string;
  body: string;
  /** Écrit par le site : un nouvel événement. */
  auto: boolean;
  open: { id: string; title: string } | null;
  to: Cible;
  event: { id: string; title: string } | null;
  people: Personne[];
  sendAt: string;
  status: 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
  sent: number;
  failed: number;
  left: number;
  error: string | null;
}
export interface MessageList {
  list: Message[];
  total: number;
  page: number;
  pages: number;
  waiting: number;
  /** Téléphones avec billet puis avec nouveautés ; ou organisateurs. */
  reach: number[];
  ready: boolean;
}
