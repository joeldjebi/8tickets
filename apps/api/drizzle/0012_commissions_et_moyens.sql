CREATE TABLE "provider_methods" (
	"provider" text NOT NULL,
	"method" text NOT NULL,
	"enabled" boolean NOT NULL,
	CONSTRAINT "provider_methods_provider_method_pk" PRIMARY KEY("provider","method")
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "commission_bp" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "commission_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "commission_xof" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "show_label" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "value" integer;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_commission_range" CHECK ("events"."commission_bp" is null or "events"."commission_bp" between 0 and 10000);