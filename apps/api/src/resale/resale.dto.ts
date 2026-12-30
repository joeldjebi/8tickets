import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';

const Percent = (what: string) => (target: object, key: string) => {
  const message = `${what} : entrez un pourcentage de 0 à 100.`;
  IsNumber({ maxDecimalPlaces: 2 }, { message })(target, key);
  Min(0, { message })(target, key);
  Max(100, { message })(target, key);
};
const HOURS = 'Fin des reventes : entrez un nombre d’heures de 0 à 720.';

export class ResaleRulesDto {
  @IsBoolean()
  on: boolean;

  @IsBoolean()
  manual: boolean;

  @IsBoolean()
  soldOutOnly: boolean;

  @Percent('Frais de revente')
  markupPercent: number;

  @Percent('Frais de l’opérateur')
  feePercent: number;

  @Percent('Part de l’organisateur')
  organizerPercent: number;

  @IsInt({ message: HOURS })
  @Min(0, { message: HOURS })
  @Max(720, { message: HOURS })
  closeHours: number;
}
export class ResaleOnDto {
  @IsBoolean()
  on: boolean;
}
export class RefuseDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: 'Dites au client pourquoi.' })
  @MaxLength(300, { message: '300 caractères au maximum.' })
  reason: string;
}

/** Demande du vendeur. Signée par le téléphone porteur quand les billets sont renforcés. */
export class ResellDto {
  @Matches(/^[0-9a-f]{16}$/)
  ref: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  at?: number;

  @IsOptional()
  @Matches(/^[\w-]{86}$/)
  signature?: string;
}
export class BuyResaleDto {
  /** Commande précédente du même acheteur, à libérer. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  replaces?: string;
}
