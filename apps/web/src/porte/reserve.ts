/** Petite armoire du navigateur (IndexedDB) : la liste des billets d'un stade est trop grande pour localStorage. */
const base = () =>
  new Promise<IDBDatabase>((ok, non) => {
    const r = indexedDB.open('8t-controle', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('etat');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => non(r.error);
  });
let ouverte: Promise<IDBDatabase> | undefined;
async function geste<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await (ouverte ??= base());
  return new Promise((ok, non) => {
    const tx = db.transaction('etat', mode),
      r = f(tx.objectStore('etat'));
    tx.oncomplete = () => ok(r.result);
    tx.onerror = tx.onabort = () => non(tx.error);
  });
}
export const lire = <T>(cle: string) => geste<T | undefined>('readonly', (s) => s.get(cle));
export const garder = (cle: string, valeur: unknown) => geste('readwrite', (s) => s.put(valeur, cle));
export const oublier = (cle: string) => geste('readwrite', (s) => s.delete(cle));
