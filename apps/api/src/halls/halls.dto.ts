import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';
import type { Plan } from './plan.js';

class HallNameDto {
  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez le nom de la salle.' })
  name: string;

  @Trim()
  @IsString()
  @Length(2, 60, { message: 'Entrez la commune ou la ville.' })
  commune: string;
}

export class HallDto extends HallNameDto {
  /** Contenu vérifié par `checkPlan`. */
  @IsObject({ message: 'Dessinez le plan de la salle.' })
  plan: Plan;

  /** Plan vérifié avec la salle : sans cela, aucun événement n'y est publié. */
  @IsBoolean()
  confirmed: boolean;

  /** Autre fiche du même bâtiment ; `null` : aucune ; absent : rien ne change. */
  @IsOptional()
  @IsUUID()
  sameAs?: string | null;
}

export class HallRequestDto extends HallNameDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500)
  note?: string;
}
