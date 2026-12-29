import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';
import { COLORS, MAX_LIBRES, type Papier, type Zones } from '../halls/plan.js';

export const CATEGORIES = [
  'Concert',
  'Festival',
  'Humour',
  'Théâtre',
  'Danse',
  'Football',
  'Sport',
  'Conférence',
  'Autre',
];

export class TicketTypeDto {
  @Trim()
  @IsString()
  @Length(1, 40, { message: 'Donnez un nom à chaque catégorie de place.' })
  name: string;

  @IsInt({ message: 'Le prix doit être un nombre entier de francs CFA.' })
  @Min(0, { message: 'Le prix ne peut pas être négatif.' })
  @Max(5_000_000, { message: 'Le prix est trop élevé.' })
  priceXof: number;

  @IsIn(COLORS, { message: 'Choisissez une couleur.' })
  color: string;

  /** Places libres seulement ; sinon le nombre vient du plan. */
  @IsOptional()
  @IsInt({ message: 'Indiquez le nombre de places de chaque catégorie.' })
  @Min(1, { message: 'Chaque catégorie compte au moins une place.' })
  @Max(MAX_LIBRES, { message: `${MAX_LIBRES} places au maximum.` })
  capacity?: number;
}

/** Lieu hors catalogue. */
export class PlaceDto {
  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Donnez le nom du lieu.' })
  name: string;

  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Donnez la commune ou la ville du lieu.' })
  commune: string;
}

export class EventDto {
  @Trim()
  @IsString()
  @Length(2, 48, { message: 'Le nom doit contenir entre 2 et 48 caractères.' })
  title: string;

  @IsIn(CATEGORIES, { message: 'Choisissez un type d’événement.' })
  category: string;

  @Trim()
  @IsString()
  @Length(10, 600, {
    message: 'La description doit contenir entre 10 et 600 caractères.',
  })
  description: string;

  /** Places non numérotées : des catégories et des quantités, sans plan. */
  @IsOptional()
  @IsBoolean()
  freeSeating?: boolean;

  @ValidateIf((e: EventDto) => !e.freeSeating || !e.place)
  @IsUUID(undefined, { message: 'Choisissez une salle.' })
  venueId?: string;

  /** Pris en compte seulement pour des places non numérotées. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PlaceDto)
  place?: PlaceDto;

  @IsISO8601({ strict: true }, { message: 'Choisissez la date de début.' })
  startsAt: string;

  @IsISO8601(
    { strict: true },
    { message: 'Choisissez l’heure d’ouverture des portes.' },
  )
  doorsAt: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Ajoutez au moins une catégorie de place.' })
  @ArrayMaxSize(COLORS.length, {
    message: 'Huit catégories de places au maximum.',
  })
  @ValidateNested({ each: true })
  @Type(() => TicketTypeDto)
  ticketTypes: TicketTypeDto[];

  /** Catégorie de chaque rang, bloc par bloc ; vérifiée par `checkZones`. */
  @ValidateIf((e: EventDto) => !e.freeSeating)
  @IsObject({ message: 'Attribuez les places sur le plan.' })
  zones?: Zones;

  /** Places gardées pour des billets papier ; vérifiées par `checkPapier`. */
  @IsOptional()
  @IsObject()
  paper?: Papier;

  /** Portes de l'événement ; vérifiées par `checkPortesEvenement`. `null` : celles de la salle. */
  @IsOptional()
  @IsArray()
  portes?: unknown[] | null;
}

export class PaperDto {
  @IsObject({ message: 'Choisissez les places sur le plan.' })
  paper: Papier;
}

export class PortesDto {
  @IsOptional()
  @IsArray()
  portes?: unknown[] | null;
}

/** Report ou changement de lieu d'un événement déjà en vente. */
export class MoveDto {
  @IsISO8601({ strict: true }, { message: 'Choisissez la date de début.' })
  startsAt: string;

  @IsISO8601(
    { strict: true },
    { message: 'Choisissez l’heure d’ouverture des portes.' },
  )
  doorsAt: string;

  /** Places non numérotées seulement ; absent, le lieu ne change pas. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PlaceDto)
  place?: PlaceDto;
}

export class PublishDto {
  /** Prévenir les téléphones qui veulent les nouveautés : oui, sauf refus. */
  @IsOptional()
  @IsBoolean()
  notify?: boolean;
}

export class SalesDto {
  @IsBoolean()
  open: boolean;

  /** Vente fermée : date où elle s'ouvrira seule. */
  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'Choisissez la date d’ouverture de la vente.' },
  )
  opensAt?: string;
}

export class FeaturedDto {
  @IsBoolean()
  featured: boolean;
}

export class EmailRuleDto {
  /** `null` : suivre le réglage général. */
  @ValidateIf((e: EmailRuleDto) => e.required !== null)
  @IsBoolean()
  required: boolean | null;
}

export class CancelDto {
  @Trim()
  @IsString()
  @Length(10, 500, {
    message: 'Expliquez l’annulation aux clients, en une phrase au moins.',
  })
  reason: string;
}

export class RejectDto {
  @Trim()
  @IsString()
  @Length(5, 500, {
    message: 'Expliquez à l’organisateur ce qu’il doit corriger.',
  })
  reason: string;
}

/** Pourcentage de 0 à 100, deux décimales au plus. `null` : suivre le taux par défaut. */
export class CommissionDto {
  @ValidateIf((c: CommissionDto) => c.percent !== null)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Entrez un pourcentage, avec deux décimales au plus.' },
  )
  @Min(0, { message: 'La commission est comprise entre 0 et 100 %.' })
  @Max(100, { message: 'La commission est comprise entre 0 et 100 %.' })
  percent: number | null;
}

/** Réductions de l'organisateur. `null` : suivre le réglage général. */
export class PromosAllowedDto {
  @ValidateIf((c: PromosAllowedDto) => c.allowed !== null)
  @IsBoolean()
  allowed: boolean | null;
}

/** Nombre de billets sans commission. `null` : suivre le plafond général. */
export class FreeTicketsDto {
  @ValidateIf((c: FreeTicketsDto) => c.max !== null)
  @IsInt({ message: 'Entrez un nombre entier de billets.' })
  @Min(0, { message: 'Entrez un nombre de 0 à 100 000.' })
  @Max(100_000, { message: 'Entrez un nombre de 0 à 100 000.' })
  max: number | null;
}
