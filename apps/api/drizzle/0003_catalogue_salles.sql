CREATE TABLE "hall_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"commune" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "venues" DROP CONSTRAINT "venues_organization_id_organizations_id_fk";
--> statement-breakpoint
DROP INDEX "venues_org_name_idx";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "zones" jsonb;--> statement-breakpoint
ALTER TABLE "ticket_types" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Tout ce qui existe utilisait le plan standard de 910 places, avec trois catégories au plus.
UPDATE "venues" SET "plan" = '{"rings":[{"start":216,"blocks":[{"id":"A","rows":[5,5,5,6,6]},{"id":"B","rows":[5,5,5,6,6]},{"id":"C","rows":[5,5,5,6,6]},{"id":"D","rows":[5,5,5,6,6]},{"id":"E","rows":[5,5,5,6,6]}]},{"start":378,"blocks":[{"id":"F","rows":[8,9,9,10,10,11]},{"id":"G","rows":[8,9,9,10,10,11]},{"id":"H","rows":[8,9,9,10,10,11]},{"id":"I","rows":[8,9,9,10,10,11]},{"id":"J","rows":[8,9,9,10,10,11]}]},{"start":548,"blocks":[{"id":"K","rows":[13,13,14,14,14,15,15]},{"id":"L","rows":[13,13,14,14,14,15,15]},{"id":"M","rows":[13,13,14,14,14,15,15]},{"id":"N","rows":[13,13,14,14,14,15,15]},{"id":"O","rows":[13,13,14,14,14,15,15]}]}]}'::jsonb, "confirmed" = true;--> statement-breakpoint
UPDATE "events" e SET "plan" = '{"rings":[{"start":216,"blocks":[{"id":"A","rows":[5,5,5,6,6]},{"id":"B","rows":[5,5,5,6,6]},{"id":"C","rows":[5,5,5,6,6]},{"id":"D","rows":[5,5,5,6,6]},{"id":"E","rows":[5,5,5,6,6]}]},{"start":378,"blocks":[{"id":"F","rows":[8,9,9,10,10,11]},{"id":"G","rows":[8,9,9,10,10,11]},{"id":"H","rows":[8,9,9,10,10,11]},{"id":"I","rows":[8,9,9,10,10,11]},{"id":"J","rows":[8,9,9,10,10,11]}]},{"start":548,"blocks":[{"id":"K","rows":[13,13,14,14,14,15,15]},{"id":"L","rows":[13,13,14,14,14,15,15]},{"id":"M","rows":[13,13,14,14,14,15,15]},{"id":"N","rows":[13,13,14,14,14,15,15]},{"id":"O","rows":[13,13,14,14,14,15,15]}]}]}'::jsonb, "zones" = CASE (SELECT count(*) FROM "ticket_types" t WHERE t."event_id" = e."id") WHEN 1 THEN '{"A":[0,0,0,0,0],"B":[0,0,0,0,0],"C":[0,0,0,0,0],"D":[0,0,0,0,0],"E":[0,0,0,0,0],"F":[0,0,0,0,0,0],"G":[0,0,0,0,0,0],"H":[0,0,0,0,0,0],"I":[0,0,0,0,0,0],"J":[0,0,0,0,0,0],"K":[0,0,0,0,0,0,0],"L":[0,0,0,0,0,0,0],"M":[0,0,0,0,0,0,0],"N":[0,0,0,0,0,0,0],"O":[0,0,0,0,0,0,0]}'::jsonb WHEN 2 THEN '{"A":[0,0,0,0,0],"B":[0,0,0,0,0],"C":[0,0,0,0,0],"D":[0,0,0,0,0],"E":[0,0,0,0,0],"F":[1,1,1,1,1,1],"G":[1,1,1,1,1,1],"H":[1,1,1,1,1,1],"I":[1,1,1,1,1,1],"J":[1,1,1,1,1,1],"K":[1,1,1,1,1,1,1],"L":[1,1,1,1,1,1,1],"M":[1,1,1,1,1,1,1],"N":[1,1,1,1,1,1,1],"O":[1,1,1,1,1,1,1]}'::jsonb ELSE '{"A":[0,0,0,0,0],"B":[0,0,0,0,0],"C":[0,0,0,0,0],"D":[0,0,0,0,0],"E":[0,0,0,0,0],"F":[1,1,1,1,1,1],"G":[1,1,1,1,1,1],"H":[1,1,1,1,1,1],"I":[1,1,1,1,1,1],"J":[1,1,1,1,1,1],"K":[1,1,1,2,2,2,2],"L":[1,1,1,2,2,2,2],"M":[1,1,1,2,2,2,2],"N":[1,1,1,2,2,2,2],"O":[1,1,1,2,2,2,2]}'::jsonb END;--> statement-breakpoint
UPDATE "ticket_types" SET "color" = (ARRAY['#E31837','#FF93A3','#FFFFFF'])["position" + 1];--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "plan" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "zones" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_types" ALTER COLUMN "color" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "plan" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "hall_requests" ADD CONSTRAINT "hall_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venues_name_idx" ON "venues" USING btree ("name","commune");--> statement-breakpoint
-- Le catalogue est commun : l'ancien lien vers un organisateur reste en base, sans être utilisé.
ALTER TABLE "venues" ALTER COLUMN "organization_id" DROP NOT NULL;