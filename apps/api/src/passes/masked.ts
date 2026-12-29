/** « j•••@gmail.com » : assez pour reconnaître son adresse, pas pour la lire. */
export const masked = (email: string) => email.replace(/^(.).*(?=@)/, '$1•••');

/** « 07 •• •• •• 39 » : le début et la fin du numéro, comme il est écrit. */
export const maskedPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, '').slice(-10);
  return digits.length < 8
    ? '•• •• ••'
    : `${digits.slice(0, 2)} •• •• •• ${digits.slice(-2)}`;
};

/** « A••• K••• » : la première lettre de chaque mot. */
export const maskedName = (name: string) =>
  name
    .trim()
    .split(/[\s-]+/)
    .map((word) => `${[...word][0] ?? ''}•••`)
    .join(' ');

/**
 * Les coordonnées d'un spectateur telles qu'un organisateur les voit : jamais en entier.
 * Se fait ici, sur le serveur : rien de complet ne part vers son navigateur ni dans ses fichiers.
 */
export const discreet = <T extends object>(row: T): T => {
  const r = { ...row } as Record<string, unknown>;
  if (typeof r.name === 'string') r.name = maskedName(r.name);
  if (typeof r.phone === 'string') r.phone = maskedPhone(r.phone);
  if (typeof r.email === 'string') r.email = masked(r.email);
  return r as T;
};
