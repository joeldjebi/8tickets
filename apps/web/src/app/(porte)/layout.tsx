import type { Metadata, Viewport } from 'next';
import '@/porte/porte.css';

export const metadata: Metadata = { title: '8Tickets', robots: { index: false }, referrer: 'no-referrer' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#E31837' };

export default function PorteLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" crossOrigin="" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Inter:wght@400;600&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
