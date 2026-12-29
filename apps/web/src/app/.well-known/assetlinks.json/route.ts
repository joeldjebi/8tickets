export const dynamic = 'force-dynamic';

const EMPREINTE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/**
 * Android ouvre les liens d'un événement dans l'app s'il retrouve ici son certificat.
 * `ANDROID_CERT_SHA256` : l'empreinte donnée par la Play Console, ou plusieurs séparées par des virgules.
 */
export function GET() {
  const prints = (process.env.ANDROID_CERT_SHA256 ?? '')
    .toUpperCase()
    .split(',')
    .map((p) => p.trim())
    .filter((p) => EMPREINTE.test(p));
  if (!prints.length) return Response.json({ message: 'Pas encore réglé.' }, { status: 404 });
  return Response.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: 'com.huittickets.android', sha256_cert_fingerprints: prints },
    },
  ]);
}
