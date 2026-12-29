import type { Metadata } from 'next';
import '@/gestion/gestion.css';
import '@/gestion/bo.css';

export const metadata: Metadata = { title: 'Espace 8Tickets', robots: { index: false } };

export default function GestionLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
