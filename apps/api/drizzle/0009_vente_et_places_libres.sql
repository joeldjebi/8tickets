ALTER TABLE "events" ALTER COLUMN "venue_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "place_name" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "place_commune" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "sales_open" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_has_place" CHECK ("events"."venue_id" is not null or ("events"."place_name" is not null and "events"."place_commune" is not null));--> statement-breakpoint
-- Les événements de démonstration restent en ligne, leur vente fermée.
UPDATE "events" SET "sales_open" = false WHERE "slug" IN ('nuit-coupe-decale', 'lagune-jazz', 'rire-a-babi', 'derby-des-rives', 'bal-des-masques');
