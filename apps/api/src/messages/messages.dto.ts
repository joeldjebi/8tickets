import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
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
import { Trim } from '../auth/auth.dto.js';

export class MessageDto {
  @IsIn(['push', 'mail'])
  channel: 'push' | 'mail';

  @IsIn(['info', 'news'])
  kind: 'info' | 'news';

  /** Les limites plus courtes des notifications sont vérifiées dans le service. */
  @Trim()
  @IsString()
  @Length(1, 120, { message: 'Écrivez un titre de 120 caractères au plus.' })
  // Sur une seule ligne : c'est aussi l'objet de l'e-mail.
  @Matches(/^[^\r\n]*$/, { message: 'Le titre tient sur une seule ligne.' })
  title: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : value,
  )
  @IsString()
  @Length(1, 5000, { message: 'Écrivez un texte de 5 000 caractères au plus.' })
  body: string;

  /** Événement ouvert par la notification. */
  @IsOptional()
  @IsUUID()
  open?: string | null;

  @IsIn(['all', 'event', 'some'])
  to: 'all' | 'event' | 'some';

  @IsOptional()
  @IsUUID()
  event?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200, { message: 'Choisissez 200 personnes au plus.' })
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  people?: string[];

  /** Vide : tout de suite. */
  @IsOptional()
  @IsDateString({}, { message: 'Choisissez une date et une heure valables.' })
  sendAt?: string | null;
}

/** Plusieurs messages préparés ensemble : tous enregistrés, ou aucun. */
export class MessagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20, { message: '20 messages au plus à la fois.' })
  @ValidateNested({ each: true })
  @Type(() => MessageDto)
  messages: MessageDto[];
}

export class MessageQuery {
  @IsIn(['push', 'mail'])
  channel: 'push' | 'mail';

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsIn(['scheduled', 'sending', 'sent', 'failed', 'cancelled'])
  view?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;
}

export class NewsOffDto {
  @Matches(/^[\w:.-]{20,4096}$/)
  token: string;
}
