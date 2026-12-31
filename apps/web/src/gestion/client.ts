/** Appel à l'API depuis le navigateur ; l'erreur porte un message prêt à afficher. */
export async function send<T = unknown>(path: string, method = 'POST', body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !form ? { 'Content-Type': 'application/json' } : undefined,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Connexion impossible. Vérifiez votre réseau, puis réessayez.');
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  if (res.status === 413) throw new Error('Image trop lourde : 10 Mo au maximum.');
  const m = data?.message;
  // Les messages des champs imbriqués commencent par leur chemin (« ticketTypes.0.… »).
  if (res.status < 500 && m) throw new Error((Array.isArray(m) ? m[0] : m).replace(/^ticketTypes\.\d+\./, ''));
  throw new Error('Un problème est survenu de notre côté. Réessayez dans un instant.');
}
/** Première page de l'espace de chacun. */
export const espaceDe = (role: string) => (role === 'organizer' ? '/organisateur' : role === 'insurer' ? '/assurance' : '/admin');
export const reason = (e: unknown) => (e instanceof Error ? e.message : 'Un problème est survenu.');
