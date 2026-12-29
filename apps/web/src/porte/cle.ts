import QRCode from 'qrcode';
import { garder, lire } from './reserve';

/**
 * La clé de ce téléphone. Elle est créée ici, ne peut pas être copiée ailleurs,
 * et signe le QR code qui change toutes les quinze secondes. Le site n'a que sa moitié publique.
 */
export const PAS = 15;
const ALGO = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNE = { name: 'ECDSA', hash: 'SHA-256' } as const;
const CHIFFRES = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$*+-/';
const FORME = /^8R[0-9A-Z$*+/-]{114}$/;

const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
const octets = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const texte = (s: string) => new TextEncoder().encode(s);
export const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const entree = (ref: string, tranche: number) => texte(`8tickets/entree/${ref}/${tranche}`);

export interface Cle {
  publique: string;
  /** Nom court, le même que celui donné par le site. */
  nom: string;
  signer(message: string): Promise<string>;
  /** Tracé et taille du QR code d'un billet, à cette heure. */
  qr(ref: string, maintenant: number): Promise<{ trace: string; taille: number }>;
}
let promesse: Promise<Cle> | undefined;
export const laCle = () => (promesse ??= charger());
async function charger(): Promise<Cle> {
  let paire = await lire<CryptoKeyPair>('cle');
  if (!paire) {
    paire = await crypto.subtle.generateKey(ALGO, false, ['sign', 'verify']);
    await garder('cle', paire);
    // Deux onglets ouverts ensemble : la dernière écrite est la bonne pour les deux.
    paire = (await lire<CryptoKeyPair>('cle'))!;
    void navigator.storage?.persist?.();
  }
  const secrete = paire.privateKey,
    publique = b64(await crypto.subtle.exportKey('raw', paire.publicKey)),
    nom = hex(await crypto.subtle.digest('SHA-256', texte(publique))).slice(0, 16);
  return {
    publique,
    nom,
    signer: async (m) => b64(await crypto.subtle.sign(SIGNE, secrete, texte(m))),
    async qr(ref, maintenant) {
      const tranche = Math.floor(maintenant / 1000 / PAS);
      const tout = new Uint8Array(76);
      for (let i = 0; i < 8; i++) tout[i] = parseInt(ref.slice(i * 2, i * 2 + 2), 16);
      new DataView(tout.buffer).setUint32(8, tranche);
      tout.set(new Uint8Array(await crypto.subtle.sign(SIGNE, secrete, entree(ref, tranche))), 12);
      let code = '8R';
      for (let i = 0; i < tout.length; i += 2) {
        const n = tout[i] * 256 + tout[i + 1];
        code += CHIFFRES[Math.floor(n / 1681)] + CHIFFRES[Math.floor(n / 41) % 41] + CHIFFRES[n % 41];
      }
      return dessin(code);
    },
  };
}
export function dessin(contenu: string) {
  const { data, size } = QRCode.create(contenu, { errorCorrectionLevel: 'M' }).modules;
  let trace = '';
  data.forEach((on, i) => {
    if (on) trace += `M${i % size} ${Math.floor(i / size)}h1v1h-1Z`;
  });
  return { trace, taille: size };
}

export interface Sceau {
  ref: string;
  tranche: number;
  signature: Uint8Array<ArrayBuffer>;
}
/** Côté porte : lit un QR code tournant. */
export function lireSceau(code: string): Sceau | null {
  if (!FORME.test(code)) return null;
  const tout = new Uint8Array(76);
  for (let i = 0; i < 38; i++) {
    const [a, b, c] = [0, 1, 2].map((k) => CHIFFRES.indexOf(code[2 + i * 3 + k]));
    const n = a * 1681 + b * 41 + c;
    if (n > 0xffff) return null;
    tout[i * 2] = n >> 8;
    tout[i * 2 + 1] = n & 255;
  }
  return { ref: hex(tout.subarray(0, 8)), tranche: new DataView(tout.buffer).getUint32(8), signature: tout.slice(12) };
}
/** Les mêmes règles que le site, pour contrôler sans réseau. */
export async function verifier(s: Sceau, publique: string, maintenant: number): Promise<'bon' | 'perime' | 'autre'> {
  if (!publique) return 'autre';
  const cle = await crypto.subtle.importKey('raw', octets(publique), ALGO, false, ['verify']);
  if (!(await crypto.subtle.verify(SIGNE, cle, s.signature, entree(s.ref, s.tranche)))) return 'autre';
  const age = maintenant / 1000 - s.tranche * PAS;
  return age >= -10 && age < 45 ? 'bon' : 'perime';
}
