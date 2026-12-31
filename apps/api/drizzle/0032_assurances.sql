ALTER TYPE "public"."user_role" ADD VALUE 'insurer';--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"cause" text NOT NULL,
	"name" text NOT NULL,
	"note" text,
	"file" text,
	"file_type" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"reason" text,
	"decided_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refunded_at" timestamp with time zone,
	"refund_reference" text,
	"told_as" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insurer_events" (
	"insurer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "insurer_events_insurer_id_event_id_pk" PRIMARY KEY("insurer_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "insurer_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insurer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_xof" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"created_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurer_moves_positive" CHECK ("insurer_moves"."amount_xof" > 0)
);
--> statement-breakpoint
CREATE TABLE "insurers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"commission_bp" integer NOT NULL,
	"max_bp" integer NOT NULL,
	"resale_bp" integer NOT NULL,
	"organizer_bp" integer NOT NULL,
	"rate_bp" integer DEFAULT 0 NOT NULL,
	"min_price_xof" integer DEFAULT 0 NOT NULL,
	"cases" jsonb NOT NULL,
	"close_hours" integer DEFAULT 24 NOT NULL,
	"offer_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurers_rates" CHECK ("insurers"."commission_bp" between 0 and 10000 and "insurers"."max_bp" between 0 and 10000
        and "insurers"."rate_bp" between 0 and "insurers"."max_bp" and "insurers"."resale_bp" >= 0
        and "insurers"."organizer_bp" >= 0 and "insurers"."resale_bp" + "insurers"."organizer_bp" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insurer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"seat_id" uuid NOT NULL,
	"price_xof" integer NOT NULL,
	"premium_xof" integer NOT NULL,
	"commission_xof" integer NOT NULL,
	"cases" jsonb NOT NULL,
	"close_hours" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_person";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_creator_has_organization";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "insurance_off" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "insurer_id" uuid;--> statement-breakpoint
ALTER TABLE "order_seats" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "insurance_xof" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resales" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "insurer_id" uuid;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurer_events" ADD CONSTRAINT "insurer_events_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurer_events" ADD CONSTRAINT "insurer_events_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurer_moves" ADD CONSTRAINT "insurer_moves_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurer_moves" ADD CONSTRAINT "insurer_moves_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_seat_id_order_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."order_seats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claims_policy_idx" ON "claims" USING btree ("policy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claims_one_open_idx" ON "claims" USING btree ("policy_id") WHERE "claims"."status" in ('sent', 'accepted');--> statement-breakpoint
CREATE INDEX "insurer_moves_idx" ON "insurer_moves" USING btree ("insurer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "policies_seat_idx" ON "policies" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "policies_order_idx" ON "policies" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "policies_insurer_idx" ON "policies" USING btree ("insurer_id","created_at");--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resales" ADD CONSTRAINT "resales_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_person" UNIQUE NULLS NOT DISTINCT("organization_id","insurer_id","email");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_creator_has_organization" CHECK ("users"."role" = 'admin' or "users"."organization_id" is not null or "users"."insurer_id" is not null);