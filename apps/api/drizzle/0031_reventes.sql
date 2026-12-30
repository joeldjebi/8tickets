ALTER TYPE "public"."order_status" ADD VALUE 'resale';--> statement-breakpoint
CREATE TABLE "resales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"seat_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"status" text NOT NULL,
	"price_xof" integer NOT NULL,
	"markup_xof" integer NOT NULL,
	"fee_xof" integer NOT NULL,
	"back_xof" integer NOT NULL,
	"organizer_xof" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"decided_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sold_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"refund_reference" text,
	"told_as" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "resale" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "resale_blocked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "resale_id" uuid;--> statement-breakpoint
ALTER TABLE "passes" ADD COLUMN "resale_id" uuid;--> statement-breakpoint
ALTER TABLE "resales" ADD CONSTRAINT "resales_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resales" ADD CONSTRAINT "resales_seat_id_order_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."order_seats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resales" ADD CONSTRAINT "resales_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resales" ADD CONSTRAINT "resales_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resales_event_idx" ON "resales" USING btree ("event_id","status");--> statement-breakpoint
CREATE INDEX "resales_order_idx" ON "resales" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "resales_one_per_seat_idx" ON "resales" USING btree ("seat_id") WHERE "resales"."status" in ('requested', 'listed');--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_resale_id_resales_id_fk" FOREIGN KEY ("resale_id") REFERENCES "public"."resales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passes" ADD CONSTRAINT "passes_resale_id_resales_id_fk" FOREIGN KEY ("resale_id") REFERENCES "public"."resales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_one_resale_idx" ON "orders" USING btree ("resale_id") WHERE "orders"."status" = 'pending';