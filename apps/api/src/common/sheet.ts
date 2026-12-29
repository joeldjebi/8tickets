import type { Response } from 'express';
import { crc32, deflateRawSync } from 'node:zlib';

export type Cell = string | number | null | undefined;
/** `xof` : montant ; `date` : texte ISO en UTC ; `nombre` : entier ; texte sinon. */
export interface Column<T> {
  title: string;
  width?: number;
  kind?: 'xof' | 'date' | 'nombre' | 'pourcent';
  value: (row: T) => Cell;
}

const iso = (v: Cell) => String(v).slice(0, 16).replace('T', ' ');

/** CSV pour un Excel réglé en français : points-virgules, et marque UTF-8 pour garder les accents. */
export function toCsv<T>(columns: Column<T>[], rows: T[]) {
  const cell = (v: Cell, kind?: string) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    let s = kind === 'date' ? iso(v) : v;
    // Un texte saisi par un client ou un organisateur ne doit jamais devenir une formule.
    if (/^[=+\-@\t\r]/.test(s) && !/^\+[\d ]+$/.test(s)) s = `'${s}`;
    return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return Buffer.from(
    '\uFEFF' +
      [
        columns.map((c) => cell(c.title)).join(';'),
        ...rows.map((r) =>
          columns.map((c) => cell(c.value(r), c.kind)).join(';'),
        ),
      ].join('\r\n') +
      '\r\n',
  );
}

const STYLE = { xof: 2, date: 3, nombre: 4, pourcent: 5 };
const xml = (s: string) =>
  s
    // Caractères de contrôle interdits en XML.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const letter = (i: number): string =>
  (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') +
  String.fromCharCode(65 + (i % 26));

/** Classeur Excel d'une feuille : titres figés, filtres, vraies dates et vrais nombres. */
export function toXlsx<T>(name: string, columns: Column<T>[], rows: T[]) {
  const text = (ref: string, s: string, style: number) =>
    `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(s).slice(0, 32000)}</t></is></c>`;
  const line = (r: T, y: number) =>
    `<row r="${y}">${columns
      .map((c, x) => {
        const v = c.value(r);
        const ref = letter(x) + y;
        if (v === null || v === undefined || v === '') return '';
        if (c.kind === 'date') {
          // Excel compte les jours depuis le 30 décembre 1899.
          const n = Date.parse(String(v)) / 86_400_000 + 25_569;
          return `<c r="${ref}" s="3"><v>${n}</v></c>`;
        }
        if (typeof v === 'number')
          return `<c r="${ref}" s="${c.kind ? STYLE[c.kind] : 0}"><v>${v}</v></c>`;
        return text(ref, v, 0);
      })
      .join('')}</row>`;
  const range = `A1:${letter(columns.length - 1)}${rows.length + 1}`;
  const sheet = xml(name.replace(/[\\/?*[\]:]/g, ' ')).slice(0, 31);
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PACK = 'http://schemas.openxmlformats.org/package/2006';
  const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip({
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheet.replaceAll("'", "''")}'!${range.replace(/[A-Z]+|\d+/g, '$$$&')}</definedName></definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0&quot; F&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="0.##&quot; %&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE31837"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(c.width ?? 14, c.title.length + 5)}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${columns.map((c, x) => text(`${letter(x)}1`, c.title, 1)).join('')}</row>${rows.map((r, i) => line(r, i + 2)).join('')}</sheetData><autoFilter ref="${range}"/></worksheet>`,
  });
}

/** Archive zip, le format d'un fichier .xlsx. */
function zip(files: Record<string, string>) {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path);
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0); // version
    meta.writeUInt16LE(0x0800, 2); // noms en UTF-8
    meta.writeUInt16LE(8, 4); // deflate
    meta.writeUInt16LE(0x21, 8); // 1er janvier 1980 : la date n'a pas d'intérêt
    meta.writeUInt32LE(crc32(raw), 10);
    meta.writeUInt32LE(data.length, 14);
    meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(name.length, 22);
    const local = Buffer.from([0x50, 0x4b, 3, 4]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), meta, tail, name);
    parts.push(local, meta, name, data);
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.set([0x50, 0x4b, 5, 6]);
  const n = Object.keys(files).length;
  end.writeUInt16LE(n, 8);
  end.writeUInt16LE(n, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
/** Un fichier à télécharger, jamais gardé en cache. */
export function sendFile(res: Response, file: { name: string; data: Buffer }) {
  res
    .set({
      'Content-Type': file.name.endsWith('.csv') ? TYPES.csv : TYPES.xlsx,
      'Content-Disposition': `attachment; filename="${file.name}"`,
      'Cache-Control': 'private, no-store',
    })
    .send(file.data);
}
