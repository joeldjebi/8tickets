import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { Mode, Payer } from './rules.js';

const Percent = (what: string) => (target: object, key: string) => {
  const message = `${what} : entrez un pourcentage de 0 à 100.`;
  IsNumber({ maxDecimalPlaces: 2 }, { message })(target, key);
  Min(0, { message })(target, key);
  Max(100, { message })(target, key);
};
const Whole =
  (what: string, min: number, max: number) => (target: object, key: string) => {
    const message = `${what} : entrez un nombre de ${min} à ${max.toLocaleString('fr-FR')}.`;
    IsInt({ message })(target, key);
    Min(min, { message })(target, key);
    Max(max, { message })(target, key);
  };

export class RefundDto {
  @Percent('Remboursement')
  percent: number;

  @IsIn(['client', 'organizer', 'platform'], {
    message: 'Choisissez qui paie les frais.',
  })
  fees: Payer;
}
export class RefundsDto {
  @ValidateNested()
  @Type(() => RefundDto)
  @IsObject()
  cancelled: RefundDto;

  @ValidateNested()
  @Type(() => RefundDto)
  @IsObject()
  postponed: RefundDto;

  @ValidateNested()
  @Type(() => RefundDto)
  @IsObject()
  soldout: RefundDto;

  @ValidateNested()
  @Type(() => RefundDto)
  @IsObject()
  late: RefundDto;

  @ValidateNested()
  @Type(() => RefundDto)
  @IsObject()
  quit: RefundDto;
}

export class RulesDto {
  @IsBoolean()
  allowed: boolean;

  @Whole('Prix minimum', 0, 10_000_000)
  minPriceXof: number;

  @Percent('Premier versement')
  firstPercent: number;

  @Whole('Nombre de versements', 2, 50)
  maxPayments: number;

  @Whole('Versement minimum', 1, 1_000_000)
  minPaymentXof: number;

  @Whole('Date limite', 0, 365)
  deadlineDays: number;

  @Whole('Délai minimum pour payer', 0, 365)
  minDays: number;

  @Percent('Places gardées')
  reservePercent: number;

  @Whole('Places retenues', 5, 60)
  holdMinutes: number;

  @Percent('Départ des alertes')
  alertFrom: number;

  @Whole('Pas des alertes', 1, 100)
  alertStep: number;

  @Percent('Alerte urgente')
  alertUrgent: number;

  @Whole('Alertes par jour', 0, 24)
  alertsPerDay: number;

  @IsArray()
  @ArrayMaxSize(10, { message: 'Dix rappels au plus.' })
  @IsInt({ each: true, message: 'Rappels : entrez des nombres de jours.' })
  @Min(1, { each: true, message: 'Rappels : un jour avant au moins.' })
  @Max(365, { each: true, message: 'Rappels : 365 jours avant au plus.' })
  reminders: number[];

  @Percent('Frais de paiement')
  feePercent: number;

  @ValidateNested()
  @Type(() => RefundsDto)
  @IsObject()
  refunds: RefundsDto;
}

/** `null` : l'événement suit les règles générales. */
export class EventRulesDto {
  @ValidateIf((d: EventRulesDto) => d.rules !== null)
  @ValidateNested()
  @Type(() => RulesDto)
  @IsObject()
  rules: RulesDto | null;
}

/** Nom de la catégorie → mode, ou `null` pour l'arrêter. Vérifié par le service. */
export class ModesDto {
  @IsObject()
  modes: Record<string, Mode | null>;
}
