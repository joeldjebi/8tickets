ALTER TYPE "public"."order_status" ADD VALUE 'plan';--> statement-breakpoint
CREATE TABLE "instalment_plans" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"mode" text NOT NULL,
	"rules" jsonb NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone,
	"paid_xof" integer DEFAULT 0 NOT NULL,
	"hold_until" timestamp with time zone,
	"postponed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_as" text,
	"refund_xof" integer DEFAULT 0 NOT NULL,
	"organizer_fee_xof" integer DEFAULT 0 NOT NULL,
	"told_paid_xof" integer DEFAULT 0 NOT NULL,
	"told_level" integer DEFAULT 100 NOT NULL,
	"stock_told_at" timestamp with time zone,
	"told_days" integer,
	"postpone_told_at" timestamp with time zone,
	"close_told_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instalment_plans_paid_positive" CHECK ("instalment_plans"."paid_xof" >= 0)
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "instalment_rules" jsonb;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "instalment" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "refund_xof" integer;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "data" jsonb;--> statement-breakpoint
ALTER TABLE "ticket_types" ADD COLUMN "instalments" text;--> statement-breakpoint
ALTER TABLE "instalment_plans" ADD CONSTRAINT "instalment_plans_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "instalment_plans_open_idx" ON "instalment_plans" USING btree ("deadline") WHERE "instalment_plans"."closed_at" is null and "instalment_plans"."started_at" is not null;