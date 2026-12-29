import { hex, lireSceau, type Sceau, verifier } from './cle';
import { garder, lire, oublier } from './reserve';

/** `douteux` : absent de la liste du téléphone alors que le réseau manque. */
export type Verdict = {
  id: string;
  /** `stale` : capture ou photo ; `moved` : le billet est ailleurs ; `copy` : ancien QR code fixe. */
  status: 'ok' | 'essai' | 'used' | 'other' | 'unknown' | 'stale' | 'moved' | 'copy' | 'douteux';
  place?: string;
  category?: string;
  usedAt?: string;
  gate?: string;
  event?: string;
  /** Jugé sans le serveur. */
  local?: boolean;
  /** Ce billet vient d'être scanné sur ce téléphone. */
  ici?: boolean;
  /** Entrée qu'un responsable peut annuler. */
  entry?: string;
};
export interface Passage extends Verdict {
  at: number;
  /** Laissé entrer hors connexion, alors qu'il avait déjà servi ailleurs. */
  double?: boolean;
  annule?: boolean;
}
interface Scan {
  id: string;
  code: string;
  at: string;
}
interface Fiche {
  gate: string;
  /** Responsable : annule une entrée, tient le guichet. */
  lead: boolean;
  /** Billets renforcés : QR code tournant. */
  secured: boolean;
  event: { title: string; startsAt: string; doorsAt: string; venue: string; commune: string };
  opensAt: string;
  closesAt: string;
}
interface Reponse extends Fiche {
  now: string;
  results: Verdict[];
  tickets: [string, string, string, string?][];
  entries: [string, string, string][];
  undone: string[];
  /** Billets annulés : invitation reprise, papier annulé. */
  gone?: string[];
}
export class AccesCoupe extends Error {}
/** Cet accès attend son code, ou il est ouvert sur un autre téléphone. */
export interface Verrou {
  reason: 'code' | 'ailleurs' | 'bloque';
  message: string;
}
export interface PlaceGuichet {
  ref: string;
  place: string;
  category: string;
  usedAt: string | null;
}

const FORME = /^8T[2-9A-HJ-NP-Z]{24}$/;
async function empreinte(code: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return hex(h);
}
/** De quoi reconnaître le même billet, même quand son QR code a changé. */
export const identite = (brut: string) => lireSceau(brut)?.ref ?? brut.trim();

/** Le contrôle d'une porte : liste des billets sur le téléphone, scans à envoyer, échanges avec le serveur. */
export class Controle {
  fiche?: Fiche;
  billets = new Map<string, [place: string, categorie: string, cle?: string]>();
  entrees = new Map<string, [heure: string, porte: string]>();
  /** Scans acceptés sans réseau, pas encore envoyés. */
  attente: Scan[] = [];
  journal: Passage[] = [];
  enLigne = false;
  coupe = '';
  verrou: Verrou | null = null;
  /** Heure du site moins heure du téléphone, qui peut être mal réglé. */
  private decalage = 0;
  /** Secret de ce téléphone pour cet accès. */
  private appareil?: string;
  private depuis?: string;
  private occupe?: Promise<void>;
  /** Faux si le téléphone n'a pas pu garder la liste : à la réouverture, on la redemande en entier. */
  private rangee = true;

  constructor(
    private readonly token: string,
    private readonly change: () => void,
  ) {}

  async ouvrir() {
    try {
      const [liste, etat, appareil] = await Promise.all([
        lire<Map<string, [string, string, string?]>>(`${this.token}/billets`),
        lire<Pick<Controle, 'fiche' | 'entrees' | 'attente' | 'journal'> & { depuis?: string; decalage?: number }>(`${this.token}/etat`),
        lire<string>(`${this.token}/appareil`),
      ]);
      this.appareil = appareil;
      if (etat && !liste) this.attente = etat.attente;
      if (liste && etat) {
        this.billets = liste;
        Object.assign(this, etat);
      }
    } catch {
      // Navigation privée : le contrôle marche, mais rien n'est gardé si la page se ferme.
    }
    this.change();
    const premier = this.echanger();
    // La liste est déjà sur le téléphone : inutile d'attendre le réseau.
    if (!this.fiche) await premier;
  }
  /** L'heure juste, même si celle du téléphone ne l'est pas. */
  private get heure() {
    return Date.now() + this.decalage;
  }
  /** Le code personnel attache l'accès à ce téléphone. Rend un message si ce n'est pas le bon. */
  async deverrouiller(pin: string) {
    try {
      const { device } = await this.appeler<{ device: string }>('/open', { pin });
      this.appareil = device;
      await garder(`${this.token}/appareil`, device).catch(() => {});
      this.verrou = null;
      this.change();
      await this.echanger();
      return '';
    } catch (e) {
      this.change();
      return (e as Error).message;
    }
  }
  /** Annule une entrée : le billet peut être scanné à nouveau. */
  async annuler(entry: string) {
    await this.appeler('/undo', { entry });
    this.journal = this.journal.map((p) => (p.id === entry ? { ...p, annule: true } : p));
    await this.echanger();
    await this.sauver();
  }
  /** Guichet : cherche les billets d'un acheteur ; il reçoit un code par e-mail. */
  guichet = (contact: string) => this.appeler<{ request: string; sentTo: string[]; tickets: PlaceGuichet[] }>('/desk', { contact });
  async entrerAuGuichet(request: string, code: string, refs: string[]) {
    const r = await this.appeler<{ entered: PlaceGuichet[]; refused: PlaceGuichet[] }>(`/desk/${request}`, { code, refs });
    void this.echanger();
    return r;
  }
  private async appeler<T>(chemin: string, corps: object): Promise<T> {
    const res = await fetch(`/api/gate/${this.token}${chemin}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...corps, device: this.appareil }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Error('Pas de réseau. Ce geste demande une connexion.');
    });
    const j = await res.json().catch(() => null);
    if (res.ok) return j;
    if (res.status === 403 && j?.reason) this.verrou = j;
    const m = Array.isArray(j?.message) ? j.message[0] : j?.message;
    throw new Error(m ?? 'Un problème est survenu. Réessayez.');
  }

  /** Le contrôle compte-t-il en ce moment, ou est-ce un essai ? */
  get ouvert() {
    const t = this.heure;
    return !!this.fiche && t >= Date.parse(this.fiche.opensAt) && t < Date.parse(this.fiche.closesAt);
  }

  /** Le contrôle n'est pas encore ouvert. */
  get avant() {
    return !!this.fiche && this.heure < Date.parse(this.fiche.opensAt);
  }

  /** Envoie les scans en attente et reçoit les nouveautés. Un seul échange à la fois. */
  echanger() {
    return (this.occupe ??= this.envoyer(this.attente.slice(0, 100), 15_000)
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        this.occupe = undefined;
        // Longue coupure : la suite part tout de suite.
        if (this.enLigne && this.attente.length) setTimeout(() => this.echanger(), 300);
      }));
  }

  async scanner(brut: string): Promise<Verdict> {
    const code = brut.trim(),
      sceau = lireSceau(code),
      scan = { id: crypto.randomUUID(), code, at: new Date(this.heure).toISOString() };
    // Un QR code qui n'est pas à nous part aussi au site : trop de refus, et la porte est signalée.
    if (!sceau && !FORME.test(code)) {
      void this.envoyer([{ ...scan, code: code.slice(0, 200) }], 5000).catch(() => {});
      return this.noter({ id: scan.id, status: 'unknown' });
    }
    const h = sceau && this.fiche?.secured !== false ? sceau.ref : await empreinte(code);
    const moi = this.journal.find((p) => p.status === 'ok' && !p.double && !p.annule && (p as Passage & { h?: string }).h === h);
    let v: Verdict | undefined;
    try {
      v = (await this.envoyer([scan], 3000)).results.find((r) => r.id === scan.id);
    } catch {
      if (this.coupe || this.verrou) throw new AccesCoupe(this.coupe || this.verrou!.message);
    }
    if (!v) v = await this.juger(h, scan, sceau);
    return this.noter({ ...v, ici: v.status === 'used' && !!moi }, h);
  }

  /** Sans réseau : la liste du téléphone décide. */
  private async juger(h: string, scan: Scan, sceau: Sceau | null): Promise<Verdict> {
    const id = scan.id,
      billet = this.billets.get(h);
    // Seuls les billets papier imprimés gardent un QR code fixe : ils sont dans la liste.
    if (this.fiche?.secured && !sceau && !billet) return { id, status: 'copy', local: true };
    if (!billet) return { id, status: 'douteux', local: true };
    const base = { id, place: billet[0], category: billet[1], local: true },
      deja = this.entrees.get(h);
    if (sceau) {
      const avis = await verifier(sceau, billet[2] ?? '', this.heure);
      // Peut-être passé sur ce téléphone à l'instant : seul le site le sait.
      if (avis === 'autre') return { ...base, status: 'moved' };
      if (avis === 'perime') return { ...base, status: 'stale' };
    }
    if (deja) return { ...base, status: 'used', usedAt: deja[0], gate: deja[1] };
    if (!this.ouvert) return { ...base, status: 'essai' };
    this.entrees.set(h, [scan.at, this.fiche!.gate]);
    this.attente = [...this.attente, scan];
    return { ...base, status: 'ok' };
  }
  private async noter(v: Verdict, h?: string) {
    this.journal = [{ ...v, at: Date.now(), ...(h ? { h } : {}) }, ...this.journal].slice(0, 200);
    this.change();
    await this.sauver();
    return v;
  }

  private async envoyer(scans: Scan[], delai: number): Promise<Reponse> {
    let res: Response;
    try {
      res = await fetch(`/api/gate/${this.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scans, since: this.depuis, device: this.appareil }),
        signal: AbortSignal.timeout(delai),
      });
      if (res.status === 404) {
        this.coupe = (await res.json()).message;
        // Accès coupé : le téléphone ne garde pas la liste.
        await Promise.all([oublier(`${this.token}/billets`), oublier(`${this.token}/etat`)]).catch(() => {});
        this.change();
        throw new AccesCoupe(this.coupe);
      }
      if (res.status === 403) {
        const j = (await res.json().catch(() => null)) as Verrou | null;
        if (j?.reason) {
          this.verrou = j;
          // Le téléphone n'a plus droit à la liste ; il garde les entrées pas encore envoyées.
          this.billets = new Map();
          this.depuis = undefined;
          await oublier(`${this.token}/billets`).catch(() => {});
          await this.sauver();
          this.change();
          throw new AccesCoupe(j.message);
        }
      }
      if (!res.ok) throw new Error(String(res.status));
      const r: Reponse = await res.json();
      this.recevoir(r);
      if (r.tickets.length || r.gone?.length || !this.rangee)
        this.rangee = await garder(`${this.token}/billets`, this.billets).then(
          () => true,
          () => false,
        );
      await this.sauver();
      return r;
    } catch (e) {
      this.enLigne = false;
      this.change();
      throw e;
    }
  }
  private recevoir(r: Reponse) {
    const { gate, lead, secured, event, opensAt, closesAt } = r;
    this.enLigne = true;
    this.verrou = null;
    this.decalage = Date.parse(r.now) - Date.now();
    // Le super admin a changé de mode : la liste n'a plus la même forme, on la redemande en entier.
    if (this.fiche && this.fiche.secured !== secured && this.depuis) {
      this.fiche = { gate, lead, secured, event, opensAt, closesAt };
      this.billets = new Map();
      this.entrees = new Map();
      this.depuis = undefined;
      setTimeout(() => this.echanger(), 300);
      return this.change();
    }
    this.fiche = { gate, lead, secured, event, opensAt, closesAt };
    for (const h of r.undone) this.entrees.delete(h);
    for (const h of r.gone ?? []) this.billets.delete(h);
    for (const [h, place, categorie, cle] of r.tickets) this.billets.set(h, [place, categorie, cle]);
    for (const [h, at, porte] of r.entries) this.entrees.set(h, [at, porte]);
    if (!this.depuis || r.now > this.depuis) this.depuis = r.now;
    const faits = new Map(r.results.map((x) => [x.id, x]));
    const envoyes = this.attente.filter((s) => faits.has(s.id));
    if (envoyes.length) {
      this.attente = this.attente.filter((s) => !faits.has(s.id));
      for (const s of envoyes) {
        const f = faits.get(s.id)!;
        if (f.status === 'used') this.journal = this.journal.map((p) => (p.id === s.id ? { ...p, double: true, usedAt: f.usedAt, gate: f.gate } : p));
      }
    }
    this.change();
  }
  private async sauver() {
    if (this.coupe) return;
    const { fiche, entrees, attente, journal, decalage } = this,
      depuis = this.rangee ? this.depuis : undefined;
    await garder(`${this.token}/etat`, { fiche, entrees, attente, journal, depuis, decalage }).catch(() => {});
  }
}
