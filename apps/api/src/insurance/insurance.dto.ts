import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Email, Trim } from '../auth/auth.dto.js';
import { PAY_METHODS } from '../payouts/payouts.service.js';

const Percent = (what: string) => (target: object, key: string) => {
  const message = `${what} : entrez un pourcentage de 0 à 100.`;
  IsNumber({ maxDecimalPlaces: 2 }, { message })(target, key);
  Min(0, { message })(target, key);
  Max(100, { message })(target, key);
};
const Whole =
  (what: string, min: number, max: number) => (target: object, key: string) => {
    const message = `${what} : entrez un nombre entier de ${min} à ${max}.`;
    IsInt({ message })(target, key);
    Min(min, { message })(target, key);
    Max(max, { message })(target, key);
  };

// ---------- Super admin ----------
export class InsuranceRulesDto {
  @IsBoolean()
  on: boolean;

  @Whole('Temps de réponse', 1, 240)
  answerHours: number;

  @Whole('Justificatifs', 1, 365)
  keepDays: number;
}
export class InsurerDto {
  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Entrez le nom de la compagnie.' })
  name: string;

  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;

  @Percent('Votre commission')
  commissionPercent: number;

  @Percent('Taux maximum')
  maxPercent: number;

  @Percent('Votre part sur la remise en vente')
  resalePercent: number;

  @Percent('Part de l’organisateur')
  organizerPercent: number;
}
export class OnDto {
  @IsBoolean()
  on: boolean;
}
export class MoveDto {
  @IsIn(['payout', 'deposit'])
  kind: 'payout' | 'deposit';

  @IsInt({ message: 'Entrez un montant en francs, sans virgule.' })
  @Min(1, { message: 'Entrez un montant.' })
  @Max(2_000_000_000)
  amountXof: number;

  @IsIn(Object.keys(PAY_METHODS), { message: 'Choisissez le moyen utilisé.' })
  method: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  reference?: string;

  @Matches(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
    message: 'Entrez la date.',
  })
  paidOn: string;
}

// ---------- Compagnie ----------
class CoverDto {
  @Matches(/^[a-z0-9-]{1,40}$/)
  code: string;

  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Écrivez chaque cas en 2 à 60 caractères.' })
  label: string;

  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Dites quel justificatif donner pour chaque cas.' })
  proof: string;
}
export class OfferDto {
  @Percent('Votre taux')
  ratePercent: number;

  @IsInt({ message: 'Prix minimum : entrez un montant en francs.' })
  @Min(0)
  @Max(100_000_000)
  minPriceXof: number;

  /** Vide : tous les événements. */
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  events: string[];

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins un cas remboursé.' })
  @ArrayMaxSize(12, { message: '12 cas au maximum.' })
  @ArrayUnique((c: CoverDto) => c.code)
  @ValidateNested({ each: true })
  @Type(() => CoverDto)
  cases: CoverDto[];

  @Whole('Dernier moment pour demander', 0, 720)
  closeHours: number;
}
export class ReasonDto {
  @Trim()
  @IsString()
  @Length(3, 300, { message: 'Dites au client pourquoi, en quelques mots.' })
  reason: string;
}
export class PageDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;
}

// ---------- Client ----------
/** Envoyée avec un fichier : tout arrive en texte. */
export class ClaimDto {
  @Matches(/^[0-9a-f]{16}$/)
  ref: string;

  @IsString()
  @MaxLength(40)
  @Matches(/./, { message: 'Dites ce qui se passe.' })
  code: string;

  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez votre nom et votre prénom.' })
  name: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500, { message: '500 caractères au maximum.' })
  note?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  at?: number;

  @IsOptional()
  @Matches(/^[\w-]{86}$/)
  signature?: string;
}
export class ClaimRefDto {
  @Matches(/^[0-9a-f]{16}$/)
  ref: string;
}
