import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const day = { message: 'Entrez une date valable.' };

/** Filtres communs aux statistiques, aux tableaux et à leurs fichiers. */
export class ReportQuery {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsUUID()
  org?: string;

  @IsOptional()
  @IsUUID()
  event?: string;

  /** Une commande : garde toutes celles du même client, sans donner ses coordonnées dans l'adresse. */
  @IsOptional()
  @IsUUID()
  buyer?: string;

  /** Moyen de paiement, ou « free » pour les commandes sans paiement. */
  @IsOptional()
  @Matches(/^[a-z_]{1,20}$/)
  method?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  /** État d'un événement ou d'un organisateur. */
  @IsOptional()
  @Matches(/^[a-z]{1,20}$/)
  view?: string;

  /** Les derniers jours, aujourd'hui compris. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3660)
  days?: number;

  @IsOptional()
  @Matches(DAY, day)
  from?: string;

  @IsOptional()
  @Matches(DAY, day)
  to?: string;

  @IsOptional()
  @Matches(/^[a-z]{1,20}$/)
  sort?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}

export class ExportQuery extends ReportQuery {
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}
