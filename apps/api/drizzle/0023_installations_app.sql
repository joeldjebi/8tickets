CREATE TABLE "app_installs" (
	"day" date NOT NULL,
	"platform" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "app_installs_day_platform_pk" PRIMARY KEY("day","platform")
);
