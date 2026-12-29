CREATE TABLE "checkins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seat_id" uuid NOT NULL,
	"gate_id" uuid NOT NULL,
	"accepted" boolean NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token" text NOT NULL,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_seat_id_order_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."order_seats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_gate_id_gates_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gates" ADD CONSTRAINT "gates_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "checkins_one_entry_idx" ON "checkins" USING btree ("seat_id") WHERE "checkins"."accepted";--> statement-breakpoint
CREATE INDEX "checkins_gate_idx" ON "checkins" USING btree ("gate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gates_token_idx" ON "gates" USING btree ("token");--> statement-breakpoint
CREATE INDEX "gates_event_idx" ON "gates" USING btree ("event_id");