import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { type Level, LEVELS } from './releases.rules.js';
import { ReleasesService } from './releases.service.js';

const NAMES: Record<Level, string> = {
  minor: 'Mineure',
  medium: 'Moyenne',
  major: 'Majeure',
};
const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class UpdateQuery {
  @IsIn(['ios', 'android'], { message: 'Choisissez iPhone ou Android.' })
  platform: 'ios' | 'android';

  @Trim()
  @Matches(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, {
    message: 'Écrivez la version avec trois nombres, comme 1.0.1.',
  })
  version: string;
}
class TextDto {
  @IsIn(LEVELS, { message: 'Choisissez le niveau.' })
  level: Level;

  @Trim()
  @Length(3, 300, { message: 'Description : de 3 à 300 caractères.' })
  notes: string;

  @IsOptional()
  @Trim()
  @MaxLength(300, { message: 'Description en anglais : 300 caractères.' })
  notesEn?: string;
}
export class ReleaseDto extends TextDto {
  @IsIn(['ios', 'android'], { message: 'Choisissez iPhone ou Android.' })
  platform: 'ios' | 'android';

  @Trim()
  @Matches(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, {
    message: 'Écrivez la version avec trois nombres, comme 1.0.1.',
  })
  version: string;

  /** Sans cela, une version obligatoire bloquerait des clients qui ne peuvent rien installer. */
  @Equals(true, {
    message: 'Confirmez que cette version est déjà disponible au public.',
  })
  inStore: boolean;
}
export class ReleaseEditDto extends TextDto {
  @IsBoolean()
  active: boolean;
}
export class UpdateRulesDto {
  @IsInt({ message: 'Mineure : entrez un nombre d’heures.' })
  @Min(1, { message: 'Mineure : 1 heure au moins.' })
  @Max(8760, { message: 'Mineure : un an au plus.' })
  minorHours: number;

  @IsInt({ message: 'Moyenne : entrez un nombre d’heures.' })
  @Min(1, { message: 'Moyenne : 1 heure au moins.' })
  @Max(8760, { message: 'Moyenne : un an au plus.' })
  mediumHours: number;
}

/** Versions annoncées aux téléphones, réglées par le super admin. */
@Role('super_admin')
@Controller('admin/app')
export class ReleasesController {
  constructor(
    private readonly releases: ReleasesService,
    private readonly audit: AuditService,
  ) {}

  @Get('releases')
  overview() {
    return this.releases.overview();
  }

  @Put('rules')
  setRules(@User() user: CurrentUser, @Body() dto: UpdateRulesDto) {
    return this.audit.settings(
      user,
      'app',
      'Rappels de mise à jour réglés',
      () => this.releases.setRules(dto),
    );
  }

  @Post('releases')
  async create(@User() user: CurrentUser, @Body() dto: ReleaseDto) {
    const { platform, version, level, notes, notesEn } = dto;
    const made = await this.releases.create(platform, version, {
      level,
      notes,
      notesEn,
    });
    await this.trace(user, 'Version de l’app annoncée', made);
    return made;
  }

  @Put('releases/:id')
  async update(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { level, notes, notesEn, active }: ReleaseEditDto,
  ) {
    const done = await this.releases.update(id, {
      level,
      notes,
      notesEn,
      active,
    });
    await this.trace(
      user,
      active ? 'Version de l’app modifiée' : 'Version de l’app arrêtée',
      done,
    );
    return done;
  }

  private trace(
    user: CurrentUser,
    action: string,
    r: { platform: string; version: string; level: Level },
  ) {
    return this.audit.write(user, {
      topic: 'app',
      action,
      changes: [
        {
          what: r.platform === 'ios' ? 'iPhone' : 'Android',
          before: null,
          after: `${r.version}, ${NAMES[r.level].toLowerCase()}`,
        },
      ],
    });
  }
}

/** L'app demande à chaque ouverture s'il existe mieux qu'elle. */
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller('app/update')
export class UpdateController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  check(@Query() { platform, version }: UpdateQuery) {
    return this.releases.check(platform, version);
  }
}
