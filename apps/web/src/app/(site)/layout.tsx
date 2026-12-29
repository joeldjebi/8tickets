import type { Metadata } from 'next';
import '@/site/site.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? 'http://localhost:3100'),
  title: '8Tickets, le maestro de la billetterie',
  description: 'Billetterie en Côte d’Ivoire : choisissez votre événement, voyez la scène depuis votre siège, payez avec Mobile Money.',
};

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* Mêmes graisses et axe optique que la maquette ; le canvas a besoin du vrai nom de la police. */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Inter:wght@400;600&display=swap" />
      </head>
      <body className="surcouleur" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
