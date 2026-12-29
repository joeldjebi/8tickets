import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

/** Clé d'un partenaire : « 8t_ » et 32 octets au hasard. Elle ne se devine pas. */
export const newKey = () => `8t_${randomBytes(32).toString('base64url')}`;
export const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex');
/** Ce que le super admin voit sans son mot de passe : les quatre derniers signes. */
export const hintOf = (key: string) => key.slice(-4);

/** `secret` : 32 octets en hexadécimal, gardés hors de la base. */
const box = (secret: string) => {
  if (!/^[0-9a-f]{64}$/i.test(secret))
    throw new Error('PARTNER_KEY_SECRET doit faire 64 signes hexadécimaux.');
  return Buffer.from(secret, 'hex');
};
/** AES-256-GCM. `id` : une clé chiffrée recopiée chez un autre partenaire ne s'ouvre pas. */
export const seal = (key: string, secret: string, id: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', box(secret), iv);
  cipher.setAAD(Buffer.from(id));
  const body = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
};
export const unseal = (sealed: string, secret: string, id: string) => {
  const bytes = Buffer.from(sealed, 'base64');
  const open = createDecipheriv(
    'aes-256-gcm',
    box(secret),
    bytes.subarray(0, 12),
  );
  open.setAAD(Buffer.from(id));
  open.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    open.update(bytes.subarray(28)),
    open.final(),
  ]).toString('utf8');
};
