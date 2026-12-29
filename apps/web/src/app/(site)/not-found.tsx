export default function NotFound() {
  return (
    <main style={{ minHeight: '100svh', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 24, padding: 24, textAlign: 'center' }}>
      <h1 style={{ fontSize: 'clamp(40px,8vw,110px)' }}>Page introuvable</h1>
      <p>L’événement est peut-être terminé ou retiré.</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="btn or" style={{ textDecoration: 'none' }} href="/">
        Voir les événements
      </a>
    </main>
  );
}
