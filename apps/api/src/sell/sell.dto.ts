import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Email, Trim } from '../auth/auth.dto.js';

/** « été 10 » s'écrit « ETE10 » : l'acheteur n'a pas à deviner la casse. */
const Code = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .normalize('NFD')
          .replace(/[\u0300-\u036f\s]/g, '')
          .toUpperCase()
      : value,
  );
const blank = ({ value }: { value: unknown }) =>
  value === null || value === '' ? undefined : value;

export class PromoDto {
  @Code()
  @Matches(/^[A-Z0-9-]{3,20}$/, {
    message: 'Le code compte 3 à 20 lettres ou chiffres, sans espace.',
  })
  code: string;

  @Transform(blank)
  @IsOptional()
  @IsInt({ message: 'Entrez un pourcentage sans virgule.' })
  @Min(1, { message: 'La remise va de 1 à 100 %.' })
  @Max(100, { message: 'La remise va de 1 à 100 %.' })
  percent?: number;

  @Transform(blank)
  @IsOptional()
  @IsInt({ message: 'Entrez un montant sans virgule.' })
  @Min(1, { message: 'Entrez le montant de la remise.' })
  @Max(10_000_000)
  amountXof?: number;

  /** « 1 acheté, 1 offert ». */
  @IsOptional()
  @IsBoolean()
  oneFree?: boolean;

  @Transform(blank)
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une catégorie.' })
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  categories?: string[];

  @Transform(blank)
  @IsOptional()
  @IsInt({ message: 'Entrez un nombre de places.' })
  @Min(1, { message: 'Entrez un nombre de places.' })
  @Max(50_000)
  maxSeats?: number;

  @Transform(blank)
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Choisissez la date de fin.' })
  endsAt?: string;
}
export class ActiveDto {
  @IsBoolean()
  active: boolean;
}
export class ApplyPromoDto {
  /** Vide : retire le code. */
  @Code()
  @IsString()
  @MaxLength(40)
  code: string;
}

export class LinkDto {
  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Donnez un nom à ce lien.' })
  name: string;
}

export class WaitDto {
  @Email()
  @IsOptional()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email?: string;

  /** Depuis l'app : l'adresse du téléphone chez Firebase. */
  @IsOptional()
  @Matches(/^[\w:.-]{10,512}$/)
  token?: string;
}

export class GuestDto {
  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez le nom de chaque invité.' })
  name: string;

  @Email()
  @IsEmail({}, { message: 'Entrez l’e-mail de chaque invité.' })
  @MaxLength(200)
  email: string;

  @IsInt({ message: 'Entrez le nombre de places.' })
  @Min(1, { message: 'Une place au moins par invité.' })
  @Max(8, { message: 'Huit places au plus par invité.' })
  seats: number;
}
export class GuestsDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Ajoutez au moins un invité.' })
  @ArrayMaxSize(100, { message: 'Cent invités au plus à la fois.' })
  @ValidateNested({ each: true })
  @Type(() => GuestDto)
  guests: GuestDto[];

  @IsString({ message: 'Choisissez une catégorie.' })
  @MaxLength(80)
  category: string;

  @Transform(blank)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  block?: string;
}

export class PapersDto {
  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Dites qui vendra ces billets.' })
  label: string;

  @IsString({ message: 'Choisissez une catégorie.' })
  @MaxLength(80)
  category: string;

  @IsInt({ message: 'Entrez le nombre de billets.' })
  @Min(1, { message: 'Entrez le nombre de billets.' })
  @Max(500, { message: 'Cinq cents billets au plus par lot.' })
  count: number;

  @Transform(blank)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  block?: string;

  /** Prix imprimé ; absent, celui de la catégorie. */
  @Transform(blank)
  @IsOptional()
  @IsInt({ message: 'Entrez un prix sans virgule.' })
  @Min(0)
  @Max(10_000_000)
  priceXof?: number;
}
export class MarkDto {
  @IsInt({ message: 'Entrez les numéros des billets.' })
  @Min(1)
  from: number;

  @IsInt({ message: 'Entrez les numéros des billets.' })
  @Min(1)
  to: number;

  @IsIn(['sold', 'unsold', 'void'])
  state: 'sold' | 'unsold' | 'void';
}

export class DateDto {
  @IsISO8601({ strict: true }, { message: 'Choisissez la date de début.' })
  startsAt: string;

  @IsISO8601(
    { strict: true },
    { message: 'Choisissez l’heure d’ouverture des portes.' },
  )
  doorsAt: string;
}
export class DuplicateDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Ajoutez au moins une date.' })
  @ArrayMaxSize(10, { message: 'Dix dates au plus à la fois.' })
  @ValidateNested({ each: true })
  @Type(() => DateDto)
  dates: DateDto[];
}
