CREATE TABLE "passes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"seat_id" uuid NOT NULL,
	"from_pass_id" uuid,
	"email" text NOT NULL,
	"device_key" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refusals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"gate_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "desk" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "secured" boolean;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "reveal_hours" integer;--> statement-breakpoint
ALTER TABLE "gates" ADD COLUMN "pin" text;--> statement-breakpoint
ALTER TABLE "gates" ADD COLUMN "pin_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gates" ADD COLUMN "device_hash" text;--> statement-breakpoint
ALTER TABLE "gates" ADD COLUMN "lead" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_seats" ADD COLUMN "pass_id" uuid;--> statement-breakpoint
ALTER TABLE "order_seats" ADD COLUMN "holder_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "device_key" text;--> statement-breakpoint
ALTER TABLE "passes" ADD CONSTRAINT "passes_seat_id_order_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."order_seats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passes" ADD CONSTRAINT "passes_from_pass_id_passes_id_fk" FOREIGN KEY ("from_pass_id") REFERENCES "public"."passes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refusals" ADD CONSTRAINT "refusals_gate_id_gates_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "passes_token_idx" ON "passes" USING btree ("token");--> statement-breakpoint
CREATE INDEX "passes_seat_idx" ON "passes" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "passes_email_idx" ON "passes" USING btree ("email");--> statement-breakpoint
CREATE INDEX "refusals_gate_idx" ON "refusals" USING btree ("gate_id","created_at");--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_cancelled_by_gates_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."gates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_seats" ADD CONSTRAINT "order_seats_pass_id_passes_id_fk" FOREIGN KEY ("pass_id") REFERENCES "public"."passes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_reveal_range" CHECK ("events"."reveal_hours" is null or "events"."reveal_hours" between 0 and 720);--> statement-breakpoint
-- Des billets déjà vendus sont peut-être imprimés : leurs événements gardent le QR code fixe.
UPDATE "events" SET "secured" = false WHERE EXISTS (SELECT 1 FROM "orders" o WHERE o."event_id" = "events"."id" AND o."status" = 'paid');
