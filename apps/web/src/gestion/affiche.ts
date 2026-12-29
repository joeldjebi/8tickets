import { hour, shortDay, weekday } from './format';

export const STYLES = ['rouge', 'nuit'] as const;
export type Style = (typeof STYLES)[number];
const L = 1200;
const H = 1600;

/** Coupe un texte en lignes, sans jamais dépasser la largeur : la taille baisse tant qu'il le faut. */
function lignes(c: CanvasRenderingContext2D, texte: string, police: (t: number) => string, taille: number, largeur: number, max: number) {
  for (let t = taille; ; t -= 6) {
    c.font = police(t);
    const list: string[] = [];
    for (const mot of texte.split(/\s+/)) {
      const avec = list.length ? `${list.at(-1)} ${mot}` : mot;
      if (list.length && c.measureText(avec).width <= largeur) list[list.length - 1] = avec;
      else list.push(mot);
    }
    if (t <= 40 || (list.length <= max && list.every((l) => c.measureText(l).width <= largeur))) return { t, list };
  }
}
const logo = () =>
  new Promise<HTMLImageElement | null>((ok) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => ok(null);
    i.src = '/m.png';
  });

/** Affiche simple, dessinée dans le navigateur : le nom, la date et le lieu, rien d'inventé. */
export async function dessiner(e: { title: string; category: string; date: string; start: string; lieu: string }, style: Style): Promise<File> {
  const ttl = (t: number) => `800 ${t}px "Bricolage Grotesque", Inter, Arial, sans-serif`;
  const txt = (t: number) => `600 ${t}px Inter, Arial, sans-serif`;
  const [m] = await Promise.all([logo(), document.fonts.load(ttl(100), e.title), document.fonts.load(txt(40), e.lieu)]);
  const toile = Object.assign(document.createElement('canvas'), { width: L, height: H });
  const c = toile.getContext('2d')!;
  const rouge = style === 'rouge';
  const fond = c.createLinearGradient(0, 0, 0, H);
  fond.addColorStop(0, rouge ? '#F0283F' : '#3A0A14');
  fond.addColorStop(1, rouge ? '#A50F26' : '#140205');
  c.fillStyle = fond;
  c.fillRect(0, 0, L, H);
  // Trois faisceaux de lumière, comme sur la scène du site.
  for (const [x, a, b] of [
    [180, 380, 760],
    [600, 330, 870],
    [1020, 440, 820],
  ]) {
    const g = c.createLinearGradient(0, 0, 0, 1050);
    g.addColorStop(0, rouge ? '#FFFFFF4D' : '#E3183780');
    g.addColorStop(1, '#FFFFFF00');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x - 26, -20);
    c.lineTo(x + 26, -20);
    c.lineTo(b, 1050);
    c.lineTo(a, 1050);
    c.fill();
  }
  // Le bord découpé d'un billet.
  c.fillStyle = '#FFFFFF';
  c.beginPath();
  c.roundRect(70, 1130, L - 140, 400, 36);
  c.fill();
  c.fillStyle = rouge ? '#BB152D' : '#1E040A';
  for (const x of [70, L - 70]) {
    c.beginPath();
    c.arc(x, 1330, 30, 0, Math.PI * 2);
    c.fill();
  }
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#FFFFFF';
  c.font = txt(40);
  if (e.category !== 'Autre') c.fillText(e.category.toUpperCase(), 80, 150);
  if (m) c.drawImage(m, L - 190, 80, 110, (110 * m.height) / m.width);
  const nom = lignes(c, e.title, ttl, 190, L - 160, 4);
  c.font = ttl(nom.t);
  const pas = nom.t * 0.98;
  nom.list.forEach((l, i) => c.fillText(l, 76, 1050 - (nom.list.length - 1 - i) * pas));
  c.fillStyle = '#2A060C';
  const jour = `${weekday(e.date)} ${shortDay(e.date)}`;
  const d = lignes(c, jour[0].toUpperCase() + jour.slice(1), ttl, 74, L - 300, 1);
  c.font = ttl(d.t);
  c.fillText(d.list.join(' '), 130, 1245);
  c.fillStyle = '#E31837';
  c.font = ttl(60);
  c.fillText(hour(`${e.date}T${e.start}`), 130, 1350);
  c.fillStyle = '#73575C';
  const l = lignes(c, e.lieu, txt, 40, L - 300, 2);
  c.font = txt(l.t);
  l.list.forEach((x, i) => c.fillText(x, 130, 1425 + i * l.t * 1.25));
  const blob = await new Promise<Blob | null>((ok) => toile.toBlob(ok, 'image/jpeg', 0.92));
  if (!blob) throw new Error('L’affiche n’a pas pu être créée. Ajoutez la vôtre.');
  return new File([blob], 'affiche.jpg', { type: 'image/jpeg' });
}
