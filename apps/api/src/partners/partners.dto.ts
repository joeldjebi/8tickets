import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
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
  @Length(1, 100, { message: '« id » doit faire de 1 à 100 signes.' })
  id?: string;

  /** Essai : seuls les codes de test répondent, rien n'est enregistré. */
  @IsOptional()
  @IsBoolean({ message: '« essai » vaut true ou false.' })
  essai?: boolean;
}
