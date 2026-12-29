ALTER TABLE "venues" ADD COLUMN "building" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
-- Les deux fiches du Palais des Sports sont le même bâtiment.
UPDATE "venues" SET "building" = '5b0c8f0e-6f0a-4c53-9a55-0d5d1c7e8a11' WHERE "commune" = 'Treichville' AND "name" IN ('Palais des Sports de Treichville', 'Palais des Sports de Treichville, concert');
