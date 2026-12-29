/** Texte d'un fichier d'agenda : caractères réservés échappés, lignes de 75 octets au plus. */
const field = (name: string, value: string) => {
  const text = `${name}:${value.replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n')}`;
  const lines: string[] = [];
  let line = '';
  for (const c of text) {
    if (Buffer.byteLength(line + c) > 74) {
      lines.push(line);
      line = ' ';
    }
    line += c;
  }
  return [...lines, line].join('\r\n');
};
const stamp = (d: Date) =>
  d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

/** Fichier « .ics », lu par tous les agendas. L'heure de fin n'est pas connue : elle n'est pas inventée. */
export const calendar = (
  e: {
    slug: string;
    title: string;
    startsAt: Date;
    doorsAt: Date;
    venueName: string;
    commune: string;
  },
  site: string,
) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//8Tickets//FR',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.slug}@8tickets.com`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(e.startsAt)}`,
    field('SUMMARY', e.title),
    field('LOCATION', `${e.venueName}, ${e.commune}, Côte d’Ivoire`),
    field(
      'DESCRIPTION',
      `Ouverture des portes à ${e.doorsAt.toISOString().slice(11, 16).replace(':', ' h ')}.\n${site}/evenement/${e.slug}`,
    ),
    `URL:${site}/evenement/${e.slug}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
