'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { EventSummary, ManagedEvent } from '@/lib/api';
import { useAction } from './action';
import { send } from './client';
import { francs, nombre, petiteDate, plural } from './format';
import { Chiffre, Groupe, Rangee } from './ui';

/** Annulation définitive d'un événement en ligne, par le super admin. */
export function Annulation({ event: e }: { event: ManagedEvent }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const { busy, error, run } = useAction();
  const vendus = e.sold ?? 0;
  return (
    <Groupe titre="Annuler l’événement" note="S’il n’aura pas lieu, même plus tard.">
      <Rangee titre="Annulation définitive" aide="Les billets sont refusés à l’entrée, les clients sont prévenus et leurs paiements passent dans les remboursements à faire. Pour une nouvelle date, utilisez plutôt « Reporter »." erreur={error}>
        {!ouvert ? (
          <button type="button" className="btn cl" onClick={() => setOuvert(true)}>
            Annuler l’événement
          </button>
        ) : (
          <form
            className="ouverture"
            onSubmit={(x) => {
              x.preventDefault();
              const reason = String(new FormData(x.currentTarget).get('reason'));
              void run(async () => {
                await send(`/admin/events/${e.id}/cancel`, 'POST', { reason });
                router.push(`/admin/evenements/${e.id}`);
                router.refresh();
              });
            }}
          >
            <label>
              Raison, envoyée telle quelle aux clients
              <textarea name="reason" required minLength={10} maxLength={500} disabled={busy} autoFocus placeholder="L’artiste est malade et ne pourra pas venir." />
            </label>
            <label className="coche">
              <input type="checkbox" required disabled={busy} />
              <span>{vendus ? `Je comprends que ${plural(vendus, 'billet vendu ne vaudra plus rien', 'billets vendus ne vaudront plus rien')} et que cela ne peut pas être défait.` : 'Je comprends que cela ne peut pas être défait.'}</span>
            </label>
            <div className="gestes">
              <button className="btn or" disabled={busy}>
                Annuler définitivement
              </button>
              <button type="button" className="btn cl" disabled={busy} onClick={() => setOuvert(false)}>
                Ne rien changer
              </button>
            </div>
          </form>
        )}
      </Rangee>
    </Groupe>
  );
}

/** Où en est un événement annulé : qui est prévenu, qui est remboursé. `bilan` manque pour un assistant. */
export function BilanAnnulation({ event: e, bilan: b, admin }: { event: ManagedEvent; bilan?: EventSummary; admin: boolean }) {
  const total = b ? b.refundCount + b.refundedCount : 0;
  return (
    <>
      <p className="motif">
        <b>Annulé{e.cancelledAt && ` le ${petiteDate(e.cancelledAt)}`} :</b> {e.cancelReason}
      </p>
      {b && (
        <section className="carte bloc">
          <div className="tete">
            <h2>Suites de l’annulation</h2>
            {admin && total > 0 && <Link href={`/admin/remboursements?evenement=${e.id}`}>Voir les remboursements</Link>}
          </div>
          <div className="chiffres trois">
            <Chiffre icone="valide" nom="Remboursements faits" valeur={`${nombre(b.refundedCount)} sur ${nombre(total)}`} note={total ? francs(b.refundedXof) : 'Aucun paiement à rendre'} part={total ? b.refundedCount / total : 0} />
            <Chiffre icone="remboursements" nom="Reste à rembourser" valeur={francs(b.refundXof)} note={plural(b.refundCount, 'client', 'clients')} />
            <Chiffre icone="messages" nom="Clients prévenus" valeur={`${nombre(b.toTell - b.notTold)} sur ${nombre(b.toTell)}`} note={b.notTold ? 'Les autres sont à appeler' : 'Par e-mail ou notification'} part={b.toTell ? (b.toTell - b.notTold) / b.toTell : 0} />
          </div>
        </section>
      )}
    </>
  );
}
