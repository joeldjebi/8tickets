import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  registerDecorator,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { Email, Trim } from '../auth/auth.dto.js';

export class PartnerDto {
  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Entrez le nom de la structure.' })
  name: string;

  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez le nom du contact.' })
  contact: string;

  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;

  /** Tous les événements en ligne, y compris les prochains. */
  @IsBoolean()
  allEvents: boolean;

  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  events: string[];
}

export class RevealDto {
  @IsString()
  @Length(1, 200, { message: 'Entrez votre mot de passe.' })
  password: string;
}

export class BlockDto {
  @IsBoolean()
  blocked: boolean;
}

/** Ce qu'envoie l'app du partenaire. */
export class PartnerScanDto {
  @Trim()
  @IsString({
    message: '« code » est obligatoire : le texte lu dans le QR code.',
  })
  @Length(1, 200, { message: '« code » doit faire de 1 à 200 signes.' })
  code: string;

  /** Adresse courte de l'événement, si plusieurs sont ouverts en même temps. */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  evenement?: string;

  /** Numéro du scan : le renvoyer après une coupure ne compte pas deux fois. */
  @IsOptional()
  @IsString()
  @Matches(/^[^\0]{1,100}$/, {
    message: '« id » doit faire de 1 à 100 signes.',
  })
  id?: string;

  /** Essai : seuls les codes de test répondent, rien n'est enregistré. */
  @IsOptional()
  @IsBoolean({ message: '« essai » vaut true ou false.' })
  essai?: boolean;

  /** Libre : gardé avec le scan et rendu tel quel dans l'historique. */
  @Json()
  data?: unknown;
}

const DATA_MAX = 10_000;
/** N'importe quelle valeur JSON, de taille raisonnable. */
function Json() {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'json',
      target: target.constructor,
      propertyName,
      validator: {
        validate(value: unknown) {
          if (value === undefined) return true;
          const text = JSON.stringify(value);
          // PostgreSQL refuse le caractère nul.
          return text.length <= DATA_MAX && !text.includes('\\u0000');
        },
        defaultMessage: () =>
          '« data » accepte du JSON, 10 000 signes au plus.',
      },
    });
}

export const REASONS = [
  'valide',
  'deja_utilise',
  'inconnu',
  'autre_evenement',
  'code_perime',
  'autre_telephone',
  'copie',
  'pas_ouvert',
];
const DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/;

/** Filtres de l'historique ; tous facultatifs. */
export class PartnerScansQuery {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  evenement?: string;

  @IsOptional()
  @IsIn(['true', 'false'], { message: '« entrer » vaut true ou false.' })
  entrer?: 'true' | 'false';

  @IsOptional()
  @IsIn(REASONS, { message: `« raison » vaut : ${REASONS.join(', ')}.` })
  raison?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  categorie?: string;

  @IsOptional()
  @Matches(/^[^\0]{1,100}$/, {
    message: '« id » doit faire de 1 à 100 signes.',
  })
  id?: string;

  @IsOptional()
  @Matches(DATE, {
    message: '« du » : écrivez 2026-12-31 ou 2026-12-31T18:00:00Z.',
  })
  du?: string;

  @IsOptional()
  @Matches(DATE, {
    message: '« au » : écrivez 2026-12-31 ou 2026-12-31T23:00:00Z.',
  })
  au?: string;

  /** JSON : garde les scans dont `data` contient ces valeurs. */
  @Transform(({ value }: { value: unknown }) => {
    try {
      return JSON.parse(String(value));
    } catch {
      return '\0';
    }
  })
  @Json()
  data?: unknown;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '« page » est un nombre.' })
  @Min(1, { message: '« page » commence à 1.' })
  @Max(100_000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '« parPage » est un nombre.' })
  @Min(1, { message: '« parPage » va de 1 à 200.' })
  @Max(200, { message: '« parPage » va de 1 à 200.' })
  parPage?: number;
}
