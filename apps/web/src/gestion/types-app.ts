export type Plateforme = 'ios' | 'android';
export type Niveau = 'minor' | 'medium' | 'major';
export interface Version {
  id: string;
  platform: Plateforme;
  version: string;
  level: Niveau;
  notes: string;
  notesEn: string | null;
  active: boolean;
  createdAt: string;
}
export interface Versions {
  rules: { minorHours: number; mediumHours: number };
  stores: Record<Plateforme, string>;
  list: Version[];
}
export interface ReglesAnnonces {
  enabled: boolean;
  fromHour: number;
  toHour: number;
  waitMinutes: number;
  perDay: number;
}
export interface Annonces {
  rules: ReglesAnnonces;
  ready: boolean;
  waiting: { id: string; title: string; startsAt: string }[];
  /** Heure prévue du prochain envoi ; vide : rien n'attend. */
  next: string | null;
}
