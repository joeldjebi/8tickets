import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Email } from '../auth/auth.dto.js';
import { METHODS, type Method } from '../payments/provider.js';

export class CreateOrderDto {
  @IsString()
  @MaxLength(200)
  event: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une place.' })
  @ArrayMaxSize(8, { message: 'Huit places maximum par commande.' })
  @ArrayUnique()
  @Matches(
    /^([A-Z]{1,2}( \p{L}{2,12})?\d{1,2}-\d{1,4}|[\p{L} ]{3,20}\/\d{1,5})$/u,
    {
      each: true,
    },
  )
  seats: string[];

  /** Commande précédente du même acheteur, à libérer s'il change de places. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  replaces?: string;

  /** Lien de suivi qui a amené l'acheteur. Inconnu, il est ignoré. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;
}

export class PayDto {
  @IsIn(Object.keys(METHODS), { message: 'Choisissez un moyen de paiement.' })
  method: Method;

  /** Numéro ivoirien à dix chiffres, avec ou sans indicatif 225. */
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const digits = value.replace(/\D/g, '');
    return digits.replace(/^(00)?225(?=\d{10}$)/, '') || undefined;
  })
  @IsOptional()
  @Matches(/^(01|05|07)\d{8}$/, {
    message: 'Entrez un numéro à 10 chiffres qui commence par 01, 05 ou 07.',
  })
  phone?: string;

  /** Vide, il est ignoré : le service dit s'il est exigé pour cet événement. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || undefined : value,
  )
  @IsOptional()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email?: string;

  /** Paiement lancé depuis l'app : l'acheteur doit y revenir. */
  @IsOptional()
  @IsBoolean()
  app?: boolean;
}

/** Un versement d'un paiement en plusieurs fois. */
export class InstalmentDto extends PayDto {
  @IsInt({ message: 'Entrez un montant en francs, sans virgule.' })
  @Min(1, { message: 'Entrez un montant.' })
  @Max(100_000_000)
  amountXof: number;
}

export class FindDto {
  /** Numéro de téléphone ou adresse e-mail donnés à l'achat. */
  @Email()
  @IsString()
  @MaxLength(200)
  contact: string;
}

export class FoundDto {
  /** Le client peut coller le code avec des espaces. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s/g, '') : value,
  )
  @Matches(/^\d{6}$/, { message: 'Entrez les 6 chiffres du code.' })
  code: string;

  /** Clé du téléphone : les billets retrouvés s'y installent, et quittent l'ancien. */
  @IsOptional()
  @Matches(/^[\w-]{87}$/)
  key?: string;
}

export class ConfirmDto {
  @IsOptional()
  @Matches(/^[\w-]{4,80}$/)
  reference?: string;
}
