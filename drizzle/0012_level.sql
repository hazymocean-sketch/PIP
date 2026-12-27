CREATE TABLE IF NOT EXISTS "level_ticks" (
	"item" text PRIMARY KEY NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL
);
