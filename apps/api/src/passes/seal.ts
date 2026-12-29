import {
  createHash,
  createPublicKey,
  type KeyObject,
  verify,
} from 'node:crypto';

/**
 * QR code tournant. Le téléphone porteur signe la place et l'heure avec une clé
 * qui ne le quitte jamais ; la porte vérifie avec la clé publique, même sans réseau.
 * Contenu : « 8R », puis référence (8 octets), tranche de temps (4), signature P-256 (64).
 */
export const STEP = 15;
/** Âge accepté, en secondes : le temps de viser, et un peu d'écart entre les horloges. */
const YOUNGEST = -10;
const OLDEST = 30;

/** 41 signes du mode « alphanumérique » des QR codes, sans l'espace : 2 octets en 3 signes. */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$*+-/';
const SHAPE = /^8R[0-9A-Z$*+/-]{114}$/;

const unpack = (text: string) => {
  const bytes = Buffer.alloc((text.length / 3) * 2);
  for (let i = 0; i < text.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => DIGITS.indexOf(text[i + k]));
    const n = a * 1681 + b * 41 + c;
    if (n > 0xffff) return null;
    bytes.writeUInt16BE(n, (i / 3) * 2);
  }
  return bytes;
};
export const pack = (bytes: Buffer) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 2) {
    const n = bytes.readUInt16BE(i);
    text +=
      DIGITS[Math.floor(n / 1681)] +
      DIGITS[Math.floor(n / 41) % 41] +
      DIGITS[n % 41];
  }
  return text;
};

/** Référence publique d'une place : le début de son identifiant. */
export const refOf = (seatId: string) =>
  seatId.replaceAll('-', '').slice(0, 16);
/** Les identifiants possibles pour une référence, pour chercher par l'index. */
export const rangeOf = (ref: string) => {
  const start = `${ref.slice(0, 8)}-${ref.slice(8, 12)}-${ref.slice(12)}`;
  return [`${start}-0000-000000000000`, `${start}-ffff-ffffffffffff`] as const;
};

export interface Seal {
  ref: string;
  /** Numéro de la tranche de quinze secondes. */
  step: number;
  signature: Buffer;
}
export const readSeal = (code: string): Seal | null => {
  if (!SHAPE.test(code)) return null;
  const bytes = unpack(code.slice(2));
  return (
    bytes && {
      ref: bytes.toString('hex', 0, 8),
      step: bytes.readUInt32BE(8),
      signature: bytes.subarray(12),
    }
  );
};
export const isFresh = (step: number, at: Date) => {
  const age = at.getTime() / 1000 - step * STEP;
  return age >= YOUNGEST && age < STEP + OLDEST;
};

/** Clé publique : point P-256 non compressé (65 octets) en base64url. */
const load = (key: string): KeyObject | null => {
  const raw = Buffer.from(key, 'base64url');
  if (raw.length !== 65 || raw[0] !== 4) return null;
  try {
    return createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: raw.toString('base64url', 1, 33),
        y: raw.toString('base64url', 33),
      },
    });
  } catch {
    return null;
  }
};
export const isKey = (key: string) => !!load(key);
/** Nom court d'un téléphone : il permet de se reconnaître, pas de signer. */
export const keyName = (key: string | null) =>
  key && createHash('sha256').update(key).digest('hex').slice(0, 16);

export const signedBy = (
  key: string | null,
  message: string,
  signature: Buffer,
) => {
  const loaded = key ? load(key) : null;
  return (
    !!loaded &&
    signature.length === 64 &&
    verify(
      'sha256',
      Buffer.from(message),
      { key: loaded, dsaEncoding: 'ieee-p1363' },
      signature,
    )
  );
};
export const entryMessage = (ref: string, step: number) =>
  `8tickets/entree/${ref}/${step}`;
