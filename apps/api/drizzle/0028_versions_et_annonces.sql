CREATE TABLE "app_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" text NOT NULL,
	"version" text NOT NULL,
	"level" text NOT NULL,
	"notes" text NOT NULL,
	"notes_en" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_releases_platform" CHECK ("app_releases"."platform" in ('ios', 'android')),
	CONSTRAINT "app_releases_level" CHECK ("app_releases"."level" in ('minor', 'medium', 'major'))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "announce_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "announced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "app_releases_version_idx" ON "app_releases" USING btree ("platform","version");