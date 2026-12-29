import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailError, Mailer } from '@nestjs/mail';
import { and, eq, inArray, lte, type SQL, sql } from 'drizzle-orm';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  type Audience,
  events,
  messages,
  messageTargets,
  newsDevices,
  pushDevices,
  users,
} from '../db/schema.js';
import { OrganizerMail } from '../mail/mails.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import { AnnounceService } from './announce.service.js';
import type { MessageDto, MessageQuery } from './messages.dto.js';

type Message = typeof messages.$inferSelect;
type Target = typeof messageTargets.$inferSelect;
type Channel = Message['channel'];

const PAGE = 20;
/** Envoyés ensemble, avant de prendre les suivants. */
const BATCH = { push: 20, mail: 5 };
/** Au-delà, un message programmé n'a plus de sens : il n'est pas envoyé en retard. */
const TOO_LATE_MS = 6 * 3_600_000;
const YEAR_MS = 366 * 86_400_000;
const TRIES = 3;
/** Pris mais sans réponse depuis ce temps : l'API s'est arrêtée au milieu. */
const LOST_MS = 5 * 60_000;
/** Une notification plus longue serait coupée par le téléphone. */
const PUSH_TITLE = 65;
const PUSH_BODY = 240;

const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
const list = (values: string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/** Écrit, programme et envoie les messages du super admin. */
/** Billets payés, même si l'événement a été annulé ensuite : on peut encore leur écrire. */
const HOLDS = sql`(o.status = 'paid' or (o.status = 'cancelled' and o.paid_at is not null))`;

@Injectable()
export class MessagesService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Messages');
  private readonly site: string;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private again = false;
  private stopped = false;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly firebase: FirebaseSender,
    private readonly mailer: Mailer,
    private readonly announce: AnnounceService,
    config: ConfigService,
  ) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
  }

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 30_000);
  }
  async onApplicationShutdown() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  // ---------- Réglage « Recevoir les nouveautés » de l'app ----------
  async follow(token: string, platform: string) {
    await this.db
      .insert(newsDevices)
      .values({ token, platform })
      .onConflictDoUpdate({ target: newsDevices.token, set: { platform } });
    return { ok: true };
  }
  async unfollow(token: string) {
    await this.db.delete(newsDevices).where(eq(newsDevices.token, token));
    return { ok: true };
  }

  // ---------- Destinataires ----------
  /** Une ligne par téléphone ou par organisateur : `target`, `name`. */
  private recipients(m: Pick<Message, 'channel' | 'kind' | 'audience'>): SQL {
    const a = m.audience;
    if (m.channel === 'mail')
      return sql`select u.email as target, u.name as name from users u
        where u.role = 'organizer' and u.access = 'owner' ${a.to === 'some' ? sql`and u.id::text in (${list(a.people)})` : sql``}`;
    if (m.kind === 'news' && a.to === 'all')
      return sql`select token as target, null::text as name from news_devices`;
    const who =
      a.to === 'event'
        ? sql`and o.event_id = ${a.event}`
        : a.to === 'some'
          ? // Un billet reçu d'un ami est suivi par son porteur, pas par l'acheteur.
            sql`and case when d.pass_id is null
                then o.phone in (${list(a.people)}) or o.email in (${list(a.people)})
                else p.email in (${list(a.people)}) end`
          : sql`and e.status = 'published' and e.starts_at > now() - interval '12 hours'`;
    return sql`select distinct d.token as target, null::text as name
        from push_devices d
        join orders o on o.id = d.order_id and ${HOLDS}
        join events e on e.id = o.event_id
        left join passes p on p.id = d.pass_id
       where p.cancelled_at is null ${who}
         ${m.kind === 'news' ? sql`and d.token in (select token from news_devices)` : sql``}`;
  }

  private async count(m: Pick<Message, 'channel' | 'kind' | 'audience'>) {
    const { rows } = await this.db.execute<{ n: number }>(
      sql`select count(*)::int as n from (${this.recipients(m)}) r`,
    );
    return rows[0].n;
  }

  /** `key` désigne la personne dans un message ; `label` et `note` la présentent. */
  async people(channel: Channel, q: string) {
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, '').replace(/^(00)?225(?=\d{10}$)/, '');
    const { rows } = await this.db.execute<{
      key: string;
      label: string;
      note: string;
    }>(
      channel === 'mail'
        ? sql`select u.id as key, u.name as label, g.name || ', ' || u.email as note
            from users u join organizations g on g.id = u.organization_id
           where u.role = 'organizer' and u.access = 'owner' and (u.name ilike ${like(q)}
             or u.email ilike ${like(q)} or g.name ilike ${like(q)})
           order by lower(u.name) limit 8`
        : sql`select c.key, c.key as label, string_agg(distinct c.title, ', ') as note from (
              select unnest(case when p.id is null then array[o.phone, o.email] else array[p.email] end) as key, e.title
                from push_devices d
                join orders o on o.id = d.order_id and ${HOLDS}
                join events e on e.id = o.event_id
                left join passes p on p.id = d.pass_id
               where p.cancelled_at is null) c
           where c.key ilike ${like(q)}
              or ${digits.length >= 4 ? sql`c.key like ${like(digits)}` : sql`false`}
           group by c.key order by c.key limit 8`,
    );
    return rows;
  }

  // ---------- Écriture ----------
  private async check(m: MessageDto) {
    if (m.channel === 'push') {
      if (m.title.length > PUSH_TITLE)
        throw new BadRequestException(
          `Titre d’une notification : ${PUSH_TITLE} caractères au plus.`,
        );
      if (m.body.length > PUSH_BODY)
        throw new BadRequestException(
          `Texte d’une notification : ${PUSH_BODY} caractères au plus.`,
        );
    } else if (m.to === 'event')
      throw new BadRequestException('Choisissez des organisateurs.');
    let audience: Audience = { to: 'all' };
    if (m.to === 'event') {
      if (!m.event)
        throw new BadRequestException('Choisissez l’événement des acheteurs.');
      audience = { to: 'event', event: m.event };
    }
    if (m.to === 'some') {
      const people = [...new Set(m.people?.map((p) => p.trim()))].filter(
        Boolean,
      );
      if (!people.length)
        throw new BadRequestException('Choisissez au moins une personne.');
      audience = { to: 'some', people };
    }
    const open = m.channel === 'push' ? (m.open ?? null) : null;
    const ids = [...new Set([open, m.to === 'event' ? m.event! : null])].filter(
      (x) => x !== null,
    );
    if (ids.length) {
      const found = await this.db
        .select({ id: events.id, status: events.status })
        .from(events)
        .where(inArray(events.id, ids));
      if (
        found.length < ids.length ||
        (open && found.find((e) => e.id === open)!.status !== 'published')
      )
        throw new BadRequestException('Cet événement n’est pas en ligne.');
    }
    const now = Date.now();
    const at = m.sendAt ? new Date(m.sendAt) : new Date(now);
    if (m.sendAt && at.getTime() <= now)
      throw new BadRequestException('Cette heure est déjà passée.');
    if (at.getTime() > now + YEAR_MS)
      throw new BadRequestException('Programmez à un an au plus.');
    return {
      channel: m.channel,
      kind: m.channel === 'mail' ? ('info' as const) : m.kind,
      title: m.title,
      body: m.body,
      openEventId: open,
      audience,
      sendAt: at,
    };
  }

  /** Un envoi immédiat qui n'atteindrait personne est refusé tout de suite. */
  private async checkNow(
    m: MessageDto,
    row: Awaited<ReturnType<typeof this.check>>,
  ) {
    if (m.sendAt) return;
    if (row.channel === 'push' && !this.firebase.ready)
      throw new BadRequestException(
        'Les notifications ne sont pas activées sur ce serveur.',
      );
    if (!(await this.count(row)))
      throw new BadRequestException(
        `« ${row.title} » n’a aucun destinataire pour le moment.`,
      );
  }

  async preview(dtos: MessageDto[]) {
    return {
      ready: this.firebase.ready,
      counts: await Promise.all(
        dtos.map(async (m) => this.count(await this.check(m))),
      ),
    };
  }

  async create(userId: string, dtos: MessageDto[]) {
    const rows = await Promise.all(dtos.map((m) => this.check(m)));
    await Promise.all(dtos.map((m, i) => this.checkNow(m, rows[i])));
    const saved = await this.db
      .insert(messages)
      .values(rows.map((r) => ({ ...r, createdBy: userId })))
      .returning({ id: messages.id });
    void this.run();
    return { ids: saved.map((m) => m.id) };
  }

  /** Seulement tant que l'envoi n'a pas commencé : la base tranche. */
  async update(id: string, dto: MessageDto) {
    const row = await this.check(dto);
    await this.checkNow(dto, row);
    const done = await this.db
      .update(messages)
      .set(row)
      .where(
        and(
          eq(messages.id, id),
          eq(messages.status, 'scheduled'),
          eq(messages.channel, row.channel),
        ),
      )
      .returning({ id: messages.id });
    if (!done.length) await this.tooLate(id);
    void this.run();
    return { ok: true };
  }

  async cancel(id: string) {
    const done = await this.db
      .update(messages)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(messages.id, id), eq(messages.status, 'scheduled')))
      .returning({ id: messages.id });
    if (!done.length) await this.tooLate(id);
    return { ok: true };
  }
  private async tooLate(id: string): Promise<never> {
    await this.one(id);
    throw new ConflictException(
      'Trop tard : ce message est parti ou a été annulé.',
    );
  }

  // ---------- Lecture ----------
  async one(id: string) {
    const [m] = await this.db
      .select()
      .from(messages)
      .where(eq(messages.id, id));
    if (!m) throw new NotFoundException('Message introuvable.');
    return (await this.present([m]))[0];
  }

  async list({ channel, q, view, page = 1 }: MessageQuery) {
    const mine = eq(messages.channel, channel);
    const where = and(
      mine,
      view ? eq(messages.status, view as Message['status']) : undefined,
      q
        ? sql`(${messages.title} ilike ${like(q)} or ${messages.body} ilike ${like(q)})`
        : undefined,
    );
    const [rows, total, waiting, reach] = await Promise.all([
      this.db
        .select()
        .from(messages)
        .where(where)
        // Ceux qui attendent d'abord, le plus proche en tête ; puis les plus récents.
        .orderBy(
          sql`${messages.status} not in ('scheduled', 'sending')`,
          sql`case when ${messages.status} in ('scheduled', 'sending') then ${messages.sendAt} end`,
          sql`${messages.sendAt} desc`,
          messages.id,
        )
        .limit(PAGE)
        .offset((page - 1) * PAGE),
      this.db.$count(messages, where),
      this.db.$count(messages, and(mine, eq(messages.status, 'scheduled'))),
      Promise.all(
        (channel === 'push'
          ? (['info', 'news'] as const)
          : ['info' as const]
        ).map((kind) => this.count({ channel, kind, audience: { to: 'all' } })),
      ),
    ]);
    return {
      list: await this.present(rows),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE)),
      waiting,
      /** Téléphones avec billet puis avec nouveautés, ou organisateurs. */
      reach,
      ready: channel === 'mail' || this.firebase.ready,
    };
  }

  /** Noms à la place des identifiants, et compte en direct pendant l'envoi. */
  private async present(rows: Message[]) {
    const eventIds = rows.flatMap((m) => [
      ...(m.openEventId ? [m.openEventId] : []),
      ...(m.audience.to === 'event' ? [m.audience.event] : []),
    ]);
    const userIds = rows.flatMap((m) =>
      m.channel === 'mail' && m.audience.to === 'some' ? m.audience.people : [],
    );
    const live = rows.filter((m) => m.status === 'sending').map((m) => m.id);
    const [titles, names, counts] = await Promise.all([
      eventIds.length
        ? this.db
            .select({ id: events.id, title: events.title })
            .from(events)
            .where(inArray(events.id, eventIds))
        : [],
      userIds.length
        ? this.db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(sql`${users.id}::text in (${list(userIds)})`)
        : [],
      live.length ? this.tally(live) : [],
    ]);
    const title = (id: string) =>
      titles.find((e) => e.id === id)?.title ?? 'Événement retiré';
    return rows.map((m) => {
      const now = counts.find((c) => c.id === m.id);
      const a = m.audience;
      return {
        id: m.id,
        channel: m.channel,
        kind: m.kind,
        title: m.title,
        body: m.body,
        auto: m.auto,
        open: m.openEventId && {
          id: m.openEventId,
          title: title(m.openEventId),
        },
        to: a.to,
        event: a.to === 'event' ? { id: a.event, title: title(a.event) } : null,
        people:
          a.to === 'some'
            ? a.people.map((key) => ({
                key,
                label:
                  m.channel === 'push'
                    ? key
                    : (names.find((u) => u.id === key)?.name ??
                      'Compte supprimé'),
              }))
            : [],
        sendAt: m.sendAt,
        status: m.status,
        sent: now?.ok ?? m.sent,
        failed: now?.failed ?? m.failed,
        left: now?.left ?? 0,
        error: m.error,
      };
    });
  }

  private tally(ids: string[]) {
    const n = (status: SQL) =>
      sql<number>`count(*) filter (where ${messageTargets.status} ${status})::int`;
    return this.db
      .select({
        id: messageTargets.messageId,
        ok: n(sql`= 'ok'`),
        failed: n(sql`= 'failed'`),
        left: n(sql`in ('waiting', 'sending')`),
      })
      .from(messageTargets)
      .where(inArray(messageTargets.messageId, ids))
      .groupBy(messageTargets.messageId);
  }

  // ---------- Envoi ----------
  /** Un seul passage à la fois ; une demande pendant un passage en ajoute un. */
  run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = (async () => {
      do {
        this.again = false;
        await this.sweep().catch((e) => this.log.error(String(e)));
      } while (this.again && !this.stopped);
      this.running = undefined;
    })());
  }

  private async sweep() {
    // Une annonce en panne ne retient pas les autres messages.
    await this.announce.sweep().catch((e) => this.log.error(String(e)));
    // Le premier à changer l'état a le message ; un autre passage ne le voit plus.
    const now = new Date();
    const due = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.status, 'scheduled'), lte(messages.sendAt, now)))
      .orderBy(messages.sendAt);
    for (const { id } of due) if (!this.stopped) await this.start(id);
    const open = await this.db
      .select()
      .from(messages)
      .where(eq(messages.status, 'sending'))
      .orderBy(messages.sendAt);
    for (const m of open) if (!this.stopped) await this.deliver(m);
  }

  /** Réserve le message et fige ses destinataires, d'un seul coup. */
  private start(id: string) {
    return this.db.transaction(async (tx) => {
      const [m] = await tx
        .update(messages)
        .set({ status: 'sending' })
        .where(
          and(
            eq(messages.id, id),
            eq(messages.status, 'scheduled'),
            lte(messages.sendAt, new Date()),
          ),
        )
        .returning();
      if (!m) return;
      if (m.sendAt.getTime() < Date.now() - TOO_LATE_MS)
        return this.finish(
          tx,
          m.id,
          0,
          0,
          'Serveur arrêté à l’heure prévue : non envoyé, trop tard.',
        );
      if (m.channel === 'push' && !this.firebase.ready)
        return this.finish(
          tx,
          m.id,
          0,
          0,
          'Les notifications ne sont pas activées sur ce serveur.',
        );
      const { rowCount } = await tx.execute(
        sql`insert into message_targets (message_id, target, name)
            select ${m.id}::uuid, r.target, r.name from (${this.recipients(m)}) r
            on conflict do nothing`,
      );
      if (!rowCount)
        await this.finish(
          tx,
          m.id,
          0,
          0,
          'Aucun destinataire à l’heure prévue.',
        );
    });
  }

  private async deliver(m: Message) {
    const [open] = m.openEventId
      ? await this.db
          .select({ slug: events.slug, cover: events.coverFile })
          .from(events)
          .where(
            and(eq(events.id, m.openEventId), eq(events.status, 'published')),
          )
      : [];
    // Interrompu en plein envoi : peut-être reçu. Mieux vaut le compter perdu que l'envoyer deux fois.
    await this.db
      .update(messageTargets)
      .set({ status: 'failed' })
      .where(
        and(
          eq(messageTargets.messageId, m.id),
          eq(messageTargets.status, 'sending'),
          lte(messageTargets.at, new Date(Date.now() - LOST_MS)),
        ),
      );
    while (!this.stopped) {
      const batch = await this.take(m);
      if (!batch.length) break;
      await Promise.all(batch.map((t) => this.sendTo(m, t, open)));
    }
    const [c] = await this.tally([m.id]);
    if (c && !c.left)
      await this.finish(
        this.db,
        m.id,
        c.ok,
        c.failed,
        c.ok
          ? null
          : m.channel === 'push'
            ? 'Aucun téléphone n’a pu être joint.'
            : 'Aucun e-mail n’est parti.',
      );
  }

  /** Marqués avant l'envoi : deux passages ne prennent jamais la même personne. */
  private take(m: Message): Promise<Target[]> {
    const next = this.db
      .select({ target: messageTargets.target })
      .from(messageTargets)
      .where(
        and(
          eq(messageTargets.messageId, m.id),
          eq(messageTargets.status, 'waiting'),
          lte(messageTargets.at, new Date()),
        ),
      )
      .limit(BATCH[m.channel])
      .for('update', { skipLocked: true });
    return this.db
      .update(messageTargets)
      .set({
        status: 'sending',
        at: new Date(),
        attempts: sql`${messageTargets.attempts} + 1`,
      })
      .where(
        and(
          eq(messageTargets.messageId, m.id),
          inArray(messageTargets.target, next),
        ),
      )
      .returning();
  }

  private async sendTo(
    m: Message,
    t: Target,
    open?: { slug: string; cover: string | null },
  ) {
    const sent =
      m.channel === 'push'
        ? await this.firebase.send(t.target, {
            title: m.title,
            body: m.body,
            event: open?.slug,
            // Un dessin SVG n'est pas une image pour Android.
            ...(m.kind === 'news' &&
              open?.cover &&
              !open.cover.endsWith('.svg') && {
                image: `${this.site}/api/covers/${encodeURIComponent(open.cover)}`,
              }),
            channel: m.kind === 'news' ? 'nouveautes' : 'billets',
            tag: m.id,
          })
        : await this.mail(m, t);
    if (sent === 'gone' && m.channel === 'push')
      // L'app a quitté ce téléphone : son adresse ne servira plus.
      await Promise.all([
        this.db.delete(newsDevices).where(eq(newsDevices.token, t.target)),
        this.db.delete(pushDevices).where(eq(pushDevices.token, t.target)),
      ]);
    const retry = sent === 'later' && t.attempts < TRIES;
    await this.db
      .update(messageTargets)
      .set({
        status: sent === 'ok' ? 'ok' : retry ? 'waiting' : 'failed',
        at: new Date(Date.now() + (retry ? t.attempts * 60_000 : 0)),
      })
      .where(
        and(
          eq(messageTargets.messageId, m.id),
          eq(messageTargets.target, t.target),
        ),
      );
  }

  /** Un e-mail par personne : personne ne voit l'adresse des autres. */
  private async mail(m: Message, t: Target) {
    try {
      await this.mailer.send(OrganizerMail, {
        to: t.name ? { name: t.name, address: t.target } : t.target,
        data: { name: t.name, title: m.title, body: m.body },
      });
      return 'ok' as const;
    } catch (e) {
      this.log.error(`Message ${m.id} : ${String(e)}`);
      return e instanceof MailError && e.permanent ? 'gone' : 'later';
    }
  }

  /** Les totaux restent ; les adresses des destinataires sont effacées. */
  private async finish(
    db: Database | Tx,
    id: string,
    sent: number,
    failed: number,
    error: string | null,
  ) {
    await db
      .update(messages)
      .set({
        status: sent ? 'sent' : 'failed',
        sent,
        failed,
        error,
        finishedAt: new Date(),
      })
      .where(eq(messages.id, id));
    await db.delete(messageTargets).where(eq(messageTargets.messageId, id));
  }
}
