import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { DB, type Database } from '../db/db.module.js';
import { events, ticketTypes } from '../db/schema.js';
import { CoversService } from '../events/covers.service.js';
import type { DateDto } from './sell.dto.js';

/** Copie un événement à d'autres dates : mêmes salle, prix, portes et affiche, en brouillon. */
@Injectable()
export class DuplicateService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly covers: CoversService,
  ) {}

  async copy(organizationId: string, id: string, dates: DateDto[]) {
    const [event] = await this.db
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.organizationId, organizationId)));
    if (!event) throw new NotFoundException('Événement introuvable.');
    const when = dates.map((d) => {
      const startsAt = new Date(d.startsAt);
      const doorsAt = new Date(d.doorsAt);
      if (startsAt <= new Date())
        throw new BadRequestException('Choisissez des dates à venir.');
      if (doorsAt > startsAt)
        throw new BadRequestException(
          'Les portes doivent ouvrir avant le début de l’événement.',
        );
      return { startsAt, doorsAt };
    });
    if (new Set(when.map((d) => d.startsAt.getTime())).size !== when.length)
      throw new BadRequestException('Deux dates sont identiques.');
    const types = await this.db
      .select()
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, id));
    // Chaque copie a son fichier : changer une affiche n'efface pas celle des autres.
    const files = await Promise.all(
      when.map(async () => {
        if (!event.coverFile) return null;
        const file = `${randomUUID()}${extname(event.coverFile)}`;
        await copyFile(
          join(this.covers.dir, event.coverFile),
          join(this.covers.dir, file),
        );
        return file;
      }),
    );
    try {
      return await this.db.transaction(async (tx) => {
        const made: { id: string; startsAt: Date }[] = [];
        for (const [i, d] of when.entries()) {
          const [copy] = await tx
            .insert(events)
            .values({
              ...d,
              organizationId,
              venueId: event.venueId,
              placeName: event.placeName,
              placeCommune: event.placeCommune,
              plan: event.plan,
              zones: event.zones,
              paper: event.paper,
              portes: event.portes,
              slug: `${event.slug.replace(/-[0-9a-f]{6}$/, '')}-${randomBytes(3).toString('hex')}`,
              title: event.title,
              category: event.category,
              description: event.description,
              coverFile: files[i],
              coverWidth: event.coverWidth,
              coverHeight: event.coverHeight,
              // Les conditions décidées par 8Tickets suivent le spectacle.
              emailRequired: event.emailRequired,
              commissionBp: event.commissionBp,
              freeMax: event.freeMax,
              promosAllowed: event.promosAllowed,
              instalmentRules: event.instalmentRules,
              resale: event.resale,
              resaleBlocked: event.resaleBlocked,
              secured: event.secured,
              revealHours: event.revealHours,
            })
            .returning({ id: events.id, startsAt: events.startsAt });
          await tx.insert(ticketTypes).values(
            types.map(
              ({ position, name, priceXof, color, capacity, instalments }) => ({
                eventId: copy.id,
                position,
                name,
                priceXof,
                color,
                capacity,
                instalments,
              }),
            ),
          );
          made.push(copy);
        }
        return made;
      });
    } catch (e) {
      await Promise.all(files.map((f) => f && this.covers.remove(f)));
      throw e;
    }
  }
}
