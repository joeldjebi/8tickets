import { NextResponse, type NextRequest } from 'next/server';
import { APP } from '@/textes/app';

/** Adresse du QR code de l'accueil : chaque téléphone arrive dans son magasin. */
export function GET(req: NextRequest) {
  const ua = req.headers.get('user-agent') ?? '';
  const la = /iPhone|iPad|iPod/.test(ua) ? APP.ios : /Android/.test(ua) ? APP.android : '';
  return new NextResponse(null, { status: 307, headers: { Location: la || '/#app', 'Cache-Control': 'no-store', Vary: 'User-Agent' } });
}
