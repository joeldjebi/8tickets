import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Email } from '../auth/auth.dto.js';

export const KEY = /^[\w-]{87}$/;

export class DeviceDto {
  /** Clé publique du téléphone. */
  @Matches(KEY)
  key: string;

  /** Code reçu par e-mail, quand un autre téléphone porte déjà les billets. */
  @IsOptional()
  @IsUUID()
  request?: string;

  @ValidateIf((d: DeviceDto) => !!d.request)
  @Matches(/^\s*(\d\s*){6}$/, { message: 'Entrez les 6 chiffres du code.' })
  code?: string;
}

/** Une demande signée par le téléphone qui porte le billet. */
export class SignedDto {
  @Matches(/^[0-9a-f]{16}$/)
  ref: string;

  /** Heure de la signature, en secondes. */
  @IsInt()
  @Min(0)
  at: number;

  @Matches(/^[\w-]{86}$/)
  signature: string;
}
export class SendDto extends SignedDto {
  @Email()
  @IsString()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;
}

export class ProtectionDto {
  @IsBoolean()
  secured: boolean;

  @IsInt()
  @Min(0)
  @Max(720)
  revealHours: number;
}
/** `null` : suivre le réglage général. */
export class EventProtectionDto {
  @ValidateIf((d: EventProtectionDto) => d.secured !== null)
  @IsBoolean()
  secured: boolean | null;

  @ValidateIf((d: EventProtectionDto) => d.revealHours !== null)
  @IsInt()
  @Min(0)
  @Max(720)
  revealHours: number | null;
}
