'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Icon } from './ico';

/** Relit les chiffres sans perdre les filtres ni la position dans la page. */
export function Actualiser() {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button type="button" className="btn cl" aria-busy={busy} disabled={busy} onClick={() => start(() => router.refresh())}>
      <Icon name="actualiser" />
      Actualiser
    </button>
  );
}
