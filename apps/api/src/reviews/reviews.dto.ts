import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';

const stars = { message: 'Choisissez une note de 1 à 5 étoiles.' };

export class ReviewDto {
  @IsInt(stars)
  @Min(1, stars)
  @Max(5, stars)
  rating: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(1000, {
    message: 'Écrivez un commentaire de 1 000 caractères au plus.',
  })
  comment?: string | null;
}

export class ReviewQuery {
  @IsOptional()
  @IsUUID()
  org?: string;

  @IsOptional()
  @IsUUID()
  event?: string;

  /** Seulement cette note. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  /** `hidden` : les avis masqués, pour le super admin. */
  @IsOptional()
  @IsIn(['hidden'])
  view?: 'hidden';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}
