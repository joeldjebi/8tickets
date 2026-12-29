/** « j•••@gmail.com » : assez pour reconnaître son adresse, pas pour la lire. */
export const masked = (email: string) => email.replace(/^(.).*(?=@)/, '$1•••');
