CREATE TABLE "partner_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"event_id" uuid,
	"ref" text,
	"accepted" boolean NOT NULL,
	"reason" text NOT NULL,
	"message" text NOT NULL,
	"seat" text,
	"category" text,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_scans" ADD CONSTRAINT "partner_scans_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_scans" ADD CONSTRAINT "partner_scans_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_scans_partner_idx" ON "partner_scans" USING btree ("partner_id","created_at");--> statement-breakpoint
CREATE INDEX "partner_scans_ref_idx" ON "partner_scans" USING btree ("partner_id","ref");