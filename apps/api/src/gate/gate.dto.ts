import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Email, Trim } from '../auth/auth.dto.js';

export class GateDto {
  @Trim()
  @IsString()
  @Length(2, 40, {
    message: 'Donnez un nom à cet accès, par exemple « Porte A ».',
  })
  name: string;

  /** Responsable : annule une entrée, tient le guichet. */
  @IsOptional()
  @IsBoolean()
  lead?: boolean;
}

/** Secret remis au téléphone à la première ouverture. */
export class AgentDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  device?: string;
}

export class PinDto {
  @Matches(/^\d{4}$/, { message: 'Entrez les 4 chiffres du code.' })
  pin: string;
}

export class UndoDto extends AgentDto {
  @IsUUID()
  entry: string;
}

export class DeskDto extends AgentDto {
  @Email()
  @IsString()
  @Length(5, 200, { message: 'Entrez un numéro ou une adresse e-mail.' })
  contact: string;
}

export class DeskEntryDto extends AgentDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s/g, '') : value,
  )
  @Matches(/^\d{6}$/, { message: 'Entrez les 6 chiffres du code.' })
  code: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une place.' })
  @ArrayMaxSize(40)
  @ArrayUnique()
  @Matches(/^[0-9a-f]{16}$/, { each: true })
  refs: string[];
}

export class ScanDto {
  /** Choisi par le téléphone : renvoyer le même scan ne compte pas deux fois. */
  @IsUUID()
  id: string;

  @IsString()
  @MaxLength(200)
  code: string;

  /** Heure du scan, qui peut précéder l'envoi si le réseau manquait. */
  @IsISO8601({ strict: true })
  at: string;
}

export class SyncDto extends AgentDto {
  /** `now` de la dernière réponse ; absent : tout renvoyer. */
  @IsOptional()
  @IsISO8601({ strict: true })
  since?: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScanDto)
  scans: ScanDto[];
}
