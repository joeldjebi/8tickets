import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, gt, isNull, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import { events, hallRequests, organizations, venues } from '../db/schema.js';
import { CoversService } from '../events/covers.service.js';
import { isDuplicate } from '../orders/orders.service.js';
import type { HallDto, HallRequestDto } from './halls.dto.js';
import { checkPlan, sizes } from './plan.js';

@Injectable()
export class HallsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly covers: CoversService,
  ) {}

  async list(hidden = false) {
    const rows = await this.db
      .select()
      .from(venues)
      .where(hidden ? undefined : eq(venues.hidden, false))
      .orderBy(asc(venues.name), asc(venues.commune));
    return rows.map((v) => ({ ...v, ...sizes(v.plan) }));
  }

  async overview() {
    const [halls, used, requests] = await Promise.all([
      this.list(true),
      this.db
        .select({ id: events.venueId, n: count() })
        .from(events)
        .groupBy(events.venueId),
      this.db
        .select({
          id: hallRequests.id,
          name: hallRequests.name,
          commune: hallRequests.commune,
          note: hallRequests.note,
          createdAt: hallRequests.createdAt,
          organization: organizations.name,
        })
        .from(hallRequests)
        .innerJoin(
          organizations,
          eq(organizations.id, hallRequests.organizationId),
        )
        .where(isNull(hallRequests.doneAt))
        .orderBy(asc(hallRequests.createdAt)),
    ]);
    return {
      halls: halls.map((h) => ({
        ...h,
        events: used.find((u) => u.id === h.id)?.n ?? 0,
      })),
      requests,
    };
  }

  async get(id: string) {
    const [hall] = await this.db.select().from(venues).where(eq(venues.id, id));
    if (!hall) throw new NotFoundException('Salle introuvable.');
    return { ...hall, ...sizes(hall.plan) };
  }

  async create({ name, commune, confirmed, plan: input, sameAs }: HallDto) {
    const plan = checkPlan(input);
    const building = await this.building(sameAs);
    const [hall] = await this.unique(
      this.db
        .insert(venues)
        .values({ name, commune, confirmed, plan, building })
        .returning(),
    );
    return hall;
  }

  /** Les événements déjà créés gardent leur copie du plan ; seules les portes suivent. */
  async update(
    id: string,
    { name, commune, confirmed, plan: input, sameAs }: HallDto,
  ) {
    const plan = checkPlan(input);
    const building = await this.building(sameAs, id);
    const [hall] = await this.unique(
      this.db
        .update(venues)
        .set({ name, commune, confirmed, plan, building })
        .where(eq(venues.id, id))
        .returning(),
    );
    if (!hall) throw new NotFoundException('Salle introuvable.');
    // Une porte corrigée l'est aussi pour les événements à venir, si leurs places n'ont pas bougé.
    await this.db
      .update(events)
      .set({
        plan: plan.portes
          ? sql`jsonb_set(${events.plan}, '{portes}', ${JSON.stringify(plan.portes)}::jsonb)`
          : sql`${events.plan} - 'portes'`,
      })
      .where(
        and(
          eq(events.venueId, id),
          gt(events.startsAt, new Date()),
          sql`${events.plan}->'rings' = ${JSON.stringify(plan.rings)}::jsonb`,
        ),
      );
    return hall;
  }

  /** Remplace la photo de repère, ou la retire sans fichier (`null`). */
  async setPhoto(id: string, input: Buffer | undefined | null) {
    const { photo: old } = await this.get(id);
    const dir = this.covers.halls;
    const photo =
      input === null ? null : (await this.covers.save(input, dir)).file;
    await this.db.update(venues).set({ photo }).where(eq(venues.id, id));
    if (old) await this.covers.remove(old, dir);
    return { photo };
  }

  async photo(id: string) {
    const { photo } = await this.get(id);
    if (!photo) throw new NotFoundException('Photo introuvable.');
    return { file: photo, root: this.covers.halls };
  }

  /** Retire une salle des listes, ou la remet. Rien n'est effacé. */
  async hide(id: string, hidden: boolean) {
    if (hidden) {
      const [used] = await this.db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.venueId, id), gt(events.startsAt, new Date())))
        .limit(1);
      if (used)
        throw new ConflictException(
          'Un événement à venir utilise cette salle : elle ne peut pas être masquée.',
        );
    }
    const [hall] = await this.db
      .update(venues)
      .set({ hidden })
      .where(eq(venues.id, id))
      .returning({ id: venues.id });
    if (!hall) throw new NotFoundException('Salle introuvable.');
    return { ok: true };
  }

  async remove(id: string) {
    const [used] = await this.db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.venueId, id))
      .limit(1);
    if (used)
      throw new ConflictException(
        'Cette salle sert à un événement : elle ne peut pas être supprimée.',
      );
    const [gone] = await this.db
      .delete(venues)
      .where(eq(venues.id, id))
      .returning();
    if (gone?.photo) await this.covers.remove(gone.photo, this.covers.halls);
    return { ok: true };
  }

  async request(
    organizationId: string,
    { name, commune, note }: HallRequestDto,
  ) {
    await this.db
      .insert(hallRequests)
      .values({ name, commune, note, organizationId });
    return { ok: true };
  }

  async closeRequest(id: string) {
    await this.db
      .update(hallRequests)
      .set({ doneAt: new Date() })
      .where(eq(hallRequests.id, id));
    return { ok: true };
  }

  /** Numéro du bâtiment ; `undefined` laisse celui de la fiche. */
  private async building(sameAs?: string | null, id?: string) {
    if (sameAs === undefined) return undefined;
    if (sameAs === null) return randomUUID();
    const [other] = await this.db
      .select({ building: venues.building })
      .from(venues)
      .where(eq(venues.id, sameAs));
    if (!other || sameAs === id)
      throw new BadRequestException('Choisissez une autre salle à relier.');
    return other.building;
  }

  private async unique<T>(work: Promise<T>) {
    try {
      return await work;
    } catch (error) {
      if (isDuplicate(error))
        throw new ConflictException(
          'Une salle porte déjà ce nom dans cette commune.',
        );
      throw error;
    }
  }
}
