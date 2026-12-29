import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, asc, eq, gt, gte, inArray, isNotNull } from 'drizzle-orm';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  events,
  messages,
  placeCommune,
  placeName,
  venues,
} from '../db/schema.js';
import { when } from '../orders/ticket-mail.service.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import {
  type AnnounceRules,
  announceRules,
  nextAt,
  setAnnounceRules,
  today,
} from './announce.rules.js';

const TITLE = 65;
const BODY = 240;
const cut = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;

/** Annonce les événements validés aux téléphones qui ont dit oui aux nouveautés. */
@Injectable()
export class AnnounceService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly firebase: FirebaseSender,
  ) {}

  /** Validés, encore en ligne et à venir, du premier au dernier validé. */
  private waiting(db: Database | Tx) {
    return db
      .select({
        id: events.id,
        title: events.title,
        startsAt: events.startsAt,
        since: events.announceAt,
        venue: placeName,
        commune: placeCommune,
      })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(
        and(
          isNotNull(events.announceAt),
          eq(events.status, 'published'),
          gt(events.startsAt, new Date()),
        ),
      )
      .orderBy(asc(events.announceAt), asc(events.id));
  }
  private sentToday(db: Database | Tx, now: Date) {
    return db.$count(
      messages,
      and(eq(messages.auto, true), gte(messages.sendAt, today(now))),
    );
  }

  async overview() {
    const now = new Date();
    const [rules, list, sent] = await Promise.all([
      announceRules(this.db),
      this.waiting(this.db),
      this.sentToday(this.db, now),
    ]);
    return {
      rules,
      ready: this.firebase.ready,
      waiting: list.map(({ id, title, startsAt }) => ({ id, title, startsAt })),
      next:
        rules.enabled && list.length
          ? nextAt(rules, list[0].since!, sent, now)
          : null,
    };
  }

  /** Coupée, la file se vide : la rallumer n'annonce pas de vieux événements. */
  async setRules(rules: AnnounceRules) {
    if (rules.fromHour >= rules.toHour)
      throw new BadRequestException(
        'L’heure de fin doit venir après l’heure de début.',
      );
    await this.db.transaction(async (tx) => {
      await setAnnounceRules(tx, rules);
      if (!rules.enabled)
        await tx
          .update(events)
          .set({ announceAt: null })
          .where(isNotNull(events.announceAt));
    });
    return this.overview();
  }

  /** Retire un événement de la prochaine annonce. */
  async skip(id: string) {
    const done = await this.db
      .update(events)
      .set({ announceAt: null })
      .where(and(eq(events.id, id), isNotNull(events.announceAt)))
      .returning({ id: events.id });
    if (!done.length)
      throw new ConflictException('Trop tard : cet événement a été annoncé.');
    return { ok: true };
  }

  /** Écrit le message quand c'est l'heure ; l'envoi suit dans le même passage. */
  async sweep(now = new Date()) {
    if (!this.firebase.ready) return;
    await this.db.transaction(async (tx) => {
      const rules = await announceRules(tx);
      const list = await this.waiting(tx);
      if (!rules.enabled || !list.length) return;
      const sent = await this.sentToday(tx, now);
      if (nextAt(rules, list[0].since!, sent, now) > now) return;
      // Le premier à vider la file écrit l'annonce ; un retrait de dernière minute est respecté.
      const taken = await tx
        .update(events)
        .set({ announceAt: null, announcedAt: now })
        .where(
          and(
            inArray(
              events.id,
              list.map((e) => e.id),
            ),
            isNotNull(events.announceAt),
          ),
        )
        .returning({ id: events.id });
      const news = list.filter((e) => taken.some((t) => t.id === e.id));
      if (!news.length) return;
      const [e] = news;
      await tx.insert(messages).values({
        channel: 'push',
        kind: 'news',
        auto: true,
        audience: { to: 'all' },
        sendAt: now,
        ...(news.length === 1
          ? {
              title: cut(`Nouveau : ${e.title}`, TITLE),
              body: cut(`${when(e.startsAt)}, ${e.venue}, ${e.commune}.`, BODY),
              openEventId: e.id,
            }
          : {
              title: `${news.length} nouveaux événements`,
              body: cut(news.map((n) => n.title).join(' · '), BODY),
            }),
      });
    });
  }
}
