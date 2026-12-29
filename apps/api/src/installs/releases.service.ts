import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import { appReleases, settings } from '../db/schema.js';
import {
  compare,
  DEFAULT_UPDATES,
  type Level,
  LEVELS,
  STORES,
  type UpdateRules,
} from './releases.rules.js';

const KEY = 'app_updates';
type Platform = 'ios' | 'android';
export interface ReleaseText {
  level: Level;
  notes: string;
  notesEn?: string;
}

/** Versions de l'app : ce que chaque téléphone doit savoir de la sienne. */
@Injectable()
export class ReleasesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async rules(): Promise<UpdateRules> {
    const [row] = await this.db
      .select()
      .from(settings)
      .where(eq(settings.key, KEY));
    return {
      ...DEFAULT_UPDATES,
      ...(row?.data as Partial<UpdateRules> | undefined),
    };
  }

  async overview() {
    const [rules, list] = await Promise.all([
      this.rules(),
      this.db.select().from(appReleases),
    ]);
    return {
      rules,
      stores: STORES,
      list: list.sort(
        (a, b) =>
          compare(b.version, a.version) || a.platform.localeCompare(b.platform),
      ),
    };
  }

  async setRules(data: UpdateRules) {
    const set = { enabled: true, data };
    await this.db
      .insert(settings)
      .values({ key: KEY, ...set })
      .onConflictDoUpdate({ target: settings.key, set });
    return this.overview();
  }

  async create(platform: Platform, version: string, text: ReleaseText) {
    const [made] = await this.db
      .insert(appReleases)
      .values({ platform, version, ...text, notesEn: text.notesEn || null })
      .onConflictDoNothing()
      .returning();
    if (!made)
      throw new ConflictException(
        `La version ${version} est déjà dans la liste. Modifiez-la.`,
      );
    return made;
  }

  async update(id: string, set: ReleaseText & { active: boolean }) {
    const [done] = await this.db
      .update(appReleases)
      .set({ ...set, notesEn: set.notesEn || null })
      .where(eq(appReleases.id, id))
      .returning();
    if (!done) throw new NotFoundException('Version introuvable.');
    return done;
  }

  /**
   * Ce qui manque à ce téléphone. Le niveau le plus fort des versions sautées l'emporte :
   * une mise à jour obligatoire le reste, même suivie d'une petite.
   */
  async check(platform: Platform, version: string) {
    const newer = (
      await this.db
        .select()
        .from(appReleases)
        .where(
          and(eq(appReleases.platform, platform), eq(appReleases.active, true)),
        )
    )
      .filter((r) => compare(r.version, version) > 0)
      .sort((a, b) => compare(b.version, a.version));
    if (!newer.length) return { update: null };
    const level =
      LEVELS[Math.max(...newer.map((r) => LEVELS.indexOf(r.level)))];
    const rules = await this.rules();
    const [last] = newer;
    return {
      update: {
        version: last.version,
        level,
        notes: last.notes,
        notesEn: last.notesEn,
        /** Attente avant de le redire ; 0 : à chaque ouverture. */
        everyHours:
          level === 'major'
            ? 0
            : level === 'medium'
              ? rules.mediumHours
              : rules.minorHours,
        url: STORES[platform],
      },
    };
  }
}
