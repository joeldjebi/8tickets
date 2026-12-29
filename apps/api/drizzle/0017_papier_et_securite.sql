ALTER TABLE "events" ADD COLUMN "paper" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "protection_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "secured_told" boolean;--> statement-breakpoint
-- Les billets déjà envoyés l'ont été avec le réglage d'aujourd'hui : seul un changement futur écrira aux clients.
UPDATE "orders" o SET "secured_told" = coalesce(e."secured", (SELECT "enabled" FROM "settings" WHERE "key" = 'ticket_security'), true) FROM "events" e WHERE e."id" = o."event_id" AND o."mailed_at" IS NOT NULL;
