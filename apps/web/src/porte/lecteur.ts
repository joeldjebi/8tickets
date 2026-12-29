import jsQR from 'jsqr';

type Detecteur = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: { new (o: { formats: string[] }): Detecteur; getSupportedFormats(): Promise<string[]> };
  }
}

/** Lecteur de QR code : celui du téléphone s'il existe (Android), sinon le nôtre (iPhone). */
export async function lecteur(): Promise<(v: HTMLVideoElement) => Promise<string | undefined>> {
  const D = window.BarcodeDetector;
  if (D && (await D.getSupportedFormats().catch(() => [] as string[])).includes('qr_code')) {
    const d = new D({ formats: ['qr_code'] });
    return async (v) => (await d.detect(v))[0]?.rawValue;
  }
  const c = document.createElement('canvas'),
    x = c.getContext('2d', { willReadFrequently: true })!;
  return async (v) => {
    // Le carré du milieu, celui du viseur, suffit et va plus vite.
    const cote = Math.min(v.videoWidth, v.videoHeight),
      n = Math.min(640, cote);
    if (!n) return;
    c.width = c.height = n;
    x.drawImage(v, (v.videoWidth - cote) / 2, (v.videoHeight - cote) / 2, cote, cote, 0, 0, n, n);
    return jsQR(x.getImageData(0, 0, n, n).data, n, n)?.data || undefined;
  };
}
