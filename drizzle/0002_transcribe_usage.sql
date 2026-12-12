CREATE TABLE "api_usage" (
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "api_usage_day_kind_pk" PRIMARY KEY("day","kind")
);
