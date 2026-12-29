ALTER TABLE "promos" DROP CONSTRAINT "promos_one_kind";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "promos_allowed" boolean;--> statement-breakpoint
ALTER TABLE "promos" ADD COLUMN "one_free" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "promos" ADD CONSTRAINT "promos_one_kind" CHECK (("promos"."percent" is not null)::int + ("promos"."amount_xof" is not null)::int + "promos"."one_free"::int = 1);